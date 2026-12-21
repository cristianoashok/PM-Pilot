//! Who can open which project, the same rules as server/lib/access.js, checked on every /api/db call.
//! A project has owners (PMs who run it and choose who is on it), other PMs, and viewers. Management reads every
//! project and never writes. An Admin manages membership and company settings and does not need project content.
//! Membership is kept apart from the documents (in the database's settings table), so no /api/db call can change it.

use std::sync::Mutex;

use serde_json::{json, Map, Value};

use crate::auth::{Auth, User};
use crate::http::Fail;
use crate::store::Store;

pub const COMPANY_ONLY: [&str; 4] = ["workspace/ai", "workspace/agent_cfg", "workspace/agent_prompts", "workspace/company"];

pub struct Access { d: Mutex<Map<String, Value>> }

fn list(v: &Value) -> Vec<String> { v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect()).unwrap_or_default() }

/// uniq: trimmed, lower case, no empties, no repeats, first one kept
fn uniq(v: Option<&Value>) -> Vec<String> {
    let items: Vec<String> = match v {
        Some(Value::Array(a)) => a.iter().map(|x| crate::auth::js_text(Some(x)).trim().to_lowercase()).collect(),
        _ => vec![],
    };
    let mut out: Vec<String> = Vec::new();
    for x in items { if !x.is_empty() && !out.contains(&x) { out.push(x); } }
    out
}

pub enum Kind { Deny, Project { pid: String, sub: String }, List, Company, Workspace }

/// What a document path is: a project's data, the project list, a company setting, a workspace document, or not allowed.
pub fn classify(p: &str) -> Kind {
    let s: Vec<&str> = p.split('/').filter(|x| !x.is_empty()).collect();
    if s.is_empty() { return Kind::Deny; }
    if s[0] == "projects" { return if s.len() >= 3 { Kind::Project { pid: s[1].into(), sub: s[2].into() } } else { Kind::Deny }; }
    if s[0] == "workspace" {
        if s.len() < 2 { return Kind::Deny; }
        let k = format!("{}/{}", s[0], s[1]);
        if k == "workspace/projects" { return Kind::List; }
        if COMPANY_ONLY.contains(&k.as_str()) { return Kind::Company; }
        return Kind::Workspace;
    }
    Kind::Deny
}

impl Access {
    pub fn open(store: &Store) -> Access {
        let mut d: Map<String, Value> = store.meta("access").and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        if !d.get("projects").map(|p| p.is_object()).unwrap_or(false) { d.insert("projects".into(), json!({})); }
        Access { d: Mutex::new(d) }
    }
    fn save(&self, store: &Store) { store.set_meta("access", &crate::auth::pretty1(&Value::Object(self.d.lock().unwrap().clone()))); }
    fn project(&self, pid: &str) -> Option<Value> { self.d.lock().unwrap()["projects"].get(pid).cloned() }

    pub fn has(&self, pid: &str) -> bool { self.project(pid).is_some() }
    pub fn ids(&self) -> Vec<String> { self.d.lock().unwrap()["projects"].as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default() }

    /// { owners, pms, viewers, created_by, created }
    pub fn get(&self, pid: &str) -> Option<Value> {
        let p = self.project(pid)?;
        let mut m = Map::new();
        for k in ["owners", "pms", "viewers"] { m.insert(k.into(), json!(list(&p[k]))); }
        if let Some(v) = p.get("created_by") { m.insert("created_by".into(), v.clone()); }
        if let Some(v) = p.get("created") { m.insert("created".into(), v.clone()); }
        Some(Value::Object(m))
    }

    pub fn register(&self, store: &Store, pid: &str, creator: &str) -> bool {
        {
            let mut d = self.d.lock().unwrap();
            let ps = d["projects"].as_object_mut().unwrap();
            if ps.contains_key(pid) { return false; }
            let c = creator.to_lowercase();
            ps.insert(pid.into(), json!({ "owners": [c], "pms": [], "viewers": [], "created_by": c, "created": crate::audit::now_iso() }));
        }
        self.save(store);
        true
    }

    pub fn remove(&self, store: &Store, pid: &str) {
        let removed = self.d.lock().unwrap()["projects"].as_object_mut().unwrap().shift_remove(pid).is_some();
        if removed { self.save(store); }
    }

    /// a project always keeps at least one owner; owners and PMs must be PM or Admin accounts
    pub fn set_members(&self, store: &Store, auth: &Auth, local: bool, pid: &str, owners: Option<&Value>, pms: Option<&Value>, viewers: Option<&Value>) -> Result<Value, Fail> {
        if !self.has(pid) { return Err(Fail::new(404, "No such project")); }
        // the Node server fails on anything that is not a list (or empty), so this one does too
        for v in [owners, pms, viewers] {
            let falsy = matches!(v, None | Some(Value::Null) | Some(Value::Bool(false))) || matches!(v, Some(Value::String(s)) if s.is_empty()) || matches!(v, Some(Value::Number(n)) if n.as_f64() == Some(0.0));
            if !falsy && !matches!(v, Some(Value::Array(_))) { return Err(Fail::new(500, "Something went wrong on the server")); }
        }
        let owners = uniq(owners);
        let pms: Vec<String> = uniq(pms).into_iter().filter(|x| !owners.contains(x)).collect();
        let viewers: Vec<String> = uniq(viewers).into_iter().filter(|x| !owners.contains(x) && !pms.contains(x)).collect();
        if local {
            let us = auth.users.lock().unwrap();
            for e in owners.iter().chain(pms.iter()) {
                let u = us.get(e);
                let disabled = u.and_then(|u| u.get("disabled")).map(|d| !matches!(d, Value::Null | Value::Bool(false))).unwrap_or(false);
                if u.is_none() || disabled { return Err(Fail::new(400, &format!("{e} is not a PM Pilot user"))); }
                let role = u.unwrap()["role"].as_str().unwrap_or("");
                if role != "pm" && role != "admin" { return Err(Fail::new(400, &format!("{e} is not a PM or Admin, so cannot be on the project team"))); }
            }
        }
        if owners.is_empty() { return Err(Fail::new(400, "A project needs at least one owner")); }
        {
            let mut d = self.d.lock().unwrap();
            let p = d["projects"][pid].as_object_mut().unwrap();
            p.insert("owners".into(), json!(owners));
            p.insert("pms".into(), json!(pms));
            p.insert("viewers".into(), json!(viewers));
        }
        self.save(store);
        Ok(self.get(pid).unwrap())
    }

    /// 'owner' | 'pm' | 'viewer' | None
    pub fn member_role(&self, user: &User, pid: &str) -> Option<&'static str> {
        let p = self.project(pid)?;
        let e = user.sub.to_lowercase();
        if e.is_empty() { return None; }
        if list(&p["owners"]).contains(&e) { return Some("owner"); }
        if list(&p["pms"]).contains(&e) { return Some("pm"); }
        if list(&p["viewers"]).contains(&e) { return Some("viewer"); }
        None
    }
    pub fn can_read(&self, user: &User, pid: &str) -> bool {
        if user.role == "management" { return self.has(pid); }
        match self.member_role(user, pid) { Some(m) => user.role == "pm" || user.role == "admin" || m == "viewer", None => false }
    }
    pub fn can_write(&self, user: &User, pid: &str) -> bool {
        if user.role != "pm" && user.role != "admin" { return false; }
        matches!(self.member_role(user, pid), Some("owner" | "pm"))
    }
    pub fn can_manage(&self, user: &User, pid: &str) -> bool { user.role == "admin" || self.member_role(user, pid) == Some("owner") }
    pub fn visible(&self, user: &User) -> Vec<String> { self.ids().into_iter().filter(|id| self.can_read(user, id) || user.role == "admin").collect() }

    /// gives existing installs an owner for every project already in the workspace list
    pub fn adopt_existing(&self, store: &Store, pids: &[String], owner: &str) { for id in pids { if !self.has(id) { self.register(store, id, owner); } } }
}

/// The decision for one /api/db call: None when allowed, or (status, error, code).
pub fn check(access: &Access, user: &User, p: &str, is_write: bool) -> Option<(u16, &'static str, Option<&'static str>)> {
    match classify(p) {
        Kind::Deny => Some((403, "This path is not available", None)),
        Kind::Project { pid, sub } => {
            if !is_write { return if access.can_read(user, &pid) { None } else { Some((403, "You are not on this project", Some("not_a_member"))) }; }
            if sub == "activity" { return Some((403, "The activity log is written by the server. It cannot be changed from the browser.", Some("blocked_by_policy"))); }
            if user.role == "management" { return Some((403, "Management has view-only access", Some("blocked_by_policy"))); }
            if access.can_write(user, &pid) { None } else { Some((403, "You are not on this project", Some("not_a_member"))) }
        }
        Kind::Company => if !is_write || Auth::is_admin(user) { None } else { Some((403, "Only an Admin can change company settings", Some("blocked_by_policy"))) },
        Kind::List => None,
        Kind::Workspace => if is_write && !Auth::can_write(user) { Some((403, "Management has view-only access", Some("blocked_by_policy"))) } else { None },
    }
}
