//! The addresses the app calls, answered the same way as server/index.js.
//! Stage 2 and 3: sign-in pages, first-account setup, sign in and out, the app files, People (admin) and /healthz.
//! The /api/db, /api/me and /door.js answers come with stages 4 and 5; until then they say so with 501.

use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use axum::body::{Body, Bytes};
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::Response;
use serde_json::{json, Map, Value};

use crate::audit::{Audit, Event};
use crate::access::{self, Access, Kind};
use crate::auth::{js_text, js_text_or_empty, Auth, User};
use crate::store::Store;
use crate::config::Config;
use crate::csp;

/// An answer that is an error: a status and the message the person sees.
#[derive(Debug)]
pub struct Fail { pub status: u16, pub message: String, pub code: Option<String> }
impl Fail {
    pub fn new(status: u16, message: &str) -> Fail { Fail { status, message: message.to_string(), code: None } }
    pub fn coded(status: u16, message: &str, code: &str) -> Fail { Fail { status, message: message.to_string(), code: Some(code.to_string()) } }
}

pub struct App {
    pub cfg: Config,
    pub auth: Auth,
    pub audit: Audit,
    pub store: Store,
    pub access: Access,
    pub approvals: crate::approvals::Approvals,
    /// events from the browser per person in the last minute: (count, start in ms)
    pub audit_rate: std::sync::Mutex<std::collections::HashMap<String, (u32, i64)>>,
    pub http: reqwest::Client,
    /// company sign-in, when AUTH_MODE=oidc
    pub oidc: Option<crate::oidc::Oidc>,
}

const ROLE_LABELS: [(&str, &str); 3] = [("admin", "Admin"), ("pm", "Project manager"), ("management", "Management (view only)")];

/// What the app needs to know about the signed-in person (window.__PMP_ME and /api/me).
fn me(app: &App, user: &User) -> Value {
    let mut mine = Map::new();
    for id in app.access.ids() {
        if let Some(m) = app.access.member_role(user, &id) { mine.insert(id, json!(m)); }
        else if user.role == "management" { mine.insert(id, json!("viewer")); }
    }
    let label = ROLE_LABELS.iter().find(|(k, _)| *k == user.role).map(|(_, v)| v.to_string()).unwrap_or_else(|| user.role.clone());
    json!({ "email": user.sub, "name": user.name, "role": user.role, "roleLabel": label, "canWrite": Auth::can_write(user), "isAdmin": Auth::is_admin(user),
        "canManage": Auth::is_admin(user) && app.cfg.mode == "local", "projects": mine, "ai": !app.cfg.anthropic_key.is_empty(), "jira": app.cfg.jira_on, "asana": app.cfg.asana_on, "mode": app.cfg.mode })
}

/// project id -> name, from the project list
fn project_names(app: &App) -> Map<String, Value> {
    let mut o = Map::new();
    if let Ok(l) = app.store.get("workspace/projects") {
        if let Some(list) = l["data"]["list"].as_array() {
            for x in list { if let Some(id) = x.get("id").filter(|v| truthy(v)) { let id = crate::auth::js_text(Some(id)); let name = x.get("name").filter(|v| truthy(v)).cloned().unwrap_or(json!(id)); o.insert(id, name); } }
        }
    }
    o
}

fn truthy(v: &Value) -> bool { !matches!(v, Value::Null | Value::Bool(false)) && !matches!(v, Value::String(s) if s.is_empty()) && !matches!(v, Value::Number(n) if n.as_f64() == Some(0.0)) }

fn access_view(app: &App, user: &User) -> Value {
    let names = project_names(app);
    let people = if app.cfg.mode == "local" && (Auth::is_admin(user) || user.role == "pm") {
        app.auth.list().as_array().unwrap().iter().map(|x| json!({ "email": x["email"], "name": x.get("name").cloned().unwrap_or(Value::Null), "role": x.get("role").cloned().unwrap_or(Value::Null) })).collect()
    } else { vec![] };
    let projects: Vec<Value> = app.access.ids().into_iter().filter(|id| Auth::is_admin(user) || app.access.can_manage(user, id) || app.access.can_read(user, id)).map(|id| {
        let mut m = Map::new();
        m.insert("id".into(), json!(id));
        m.insert("name".into(), names.get(&id).cloned().unwrap_or(json!(id)));
        if let Some(Value::Object(g)) = app.access.get(&id) { for (k, v) in g { m.insert(k, v); } }
        m.insert("canManage".into(), json!(app.access.can_manage(user, &id)));
        m.insert("mine".into(), app.access.member_role(user, &id).map(|r| json!(r)).unwrap_or(Value::Null));
        Value::Object(m)
    }).collect();
    json!({ "projects": projects, "people": people, "mode": app.cfg.mode })
}

/// The project list is one document; each person gets, and can change, only the part they may see.
fn list_read(app: &App, user: &User) -> Result<Value, Fail> {
    let mut r = app.store.get("workspace/projects")?;
    if r["exists"] != json!(true) { return Ok(r); }
    let keep = app.access.visible(user);
    let list: Vec<Value> = r["data"]["list"].as_array().cloned().unwrap_or_default().into_iter()
        .filter(|x| x.get("id").filter(|v| truthy(v)).map(|id| keep.contains(&crate::auth::js_text(Some(id)))).unwrap_or(false)).collect();
    if let Value::Object(d) = &mut r["data"] { d.insert("list".into(), json!(list)); }
    Ok(r)
}

fn list_write(app: &App, user: &User, data: Option<&Value>, ip: &str) -> Result<Value, Fail> {
    if !Auth::can_write(user) { return Err(Fail::new(403, "Management has view-only access")); } // thrown in Node: the answer has no code
    let Some(Value::Object(data)) = data else { return Err(Fail::new(400, "A document must be an object")) };
    let cur = app.store.get("workspace/projects")?;
    let old: Vec<Value> = if cur["exists"] == json!(true) { cur["data"]["list"].as_array().cloned().unwrap_or_default() } else { vec![] };
    let inc: Vec<Value> = data.get("list").and_then(|l| l.as_array()).cloned().unwrap_or_default();
    let id_of = |x: &Value| x.get("id").filter(|v| truthy(v)).map(|v| crate::auth::js_text(Some(v)));
    let mut inc_m: Map<String, Value> = Map::new(); for x in &inc { if let Some(id) = id_of(x) { inc_m.insert(id, x.clone()); } }
    let mut old_ids: Vec<String> = vec![]; for x in &old { if let Some(id) = id_of(x) { old_ids.push(id); } }
    let mut out: Vec<Value> = vec![];
    // a project already in the list stays unless an owner removed it; one the person cannot write keeps its stored entry
    for x in &old {
        let Some(id) = id_of(x) else { continue };
        if let Some(n) = inc_m.get(&id) { out.push(if app.access.can_write(user, &id) { n.clone() } else { x.clone() }); }
        else if app.access.can_manage(user, &id) && app.access.can_read(user, &id) {
            app.access.remove(&app.store, &id);
            app.store.delete_prefix(&format!("projects/{id}"), Some("activity"))?;
            let name = x.get("name").filter(|v| truthy(v)).map(|v| crate::auth::js_text(Some(v))).unwrap_or(id.clone());
            app.audit.append(Event { user: &user.sub, role: &user.role, action: "project.delete", kind: "project", project: &id, target: &name, detail: "project data removed; its activity log is kept", ok: true, ip });
        } else { out.push(x.clone()); }
    }
    for x in &inc {
        let Some(id) = id_of(x) else { continue };
        if old_ids.contains(&id) { continue; }
        if !app.access.has(&id) {
            if app.store.has_prefix(&format!("projects/{id}"))? && !app.access.can_write(user, &id) { continue; }
            app.access.register(&app.store, &id, &user.sub);
            let name = x.get("name").filter(|v| truthy(v)).map(|v| crate::auth::js_text(Some(v))).unwrap_or(id.clone());
            app.audit.append(Event { user: &user.sub, role: &user.role, action: "project.create", kind: "project", project: &id, target: &name, ok: true, ip, ..Default::default() });
        }
        if app.access.can_write(user, &id) { out.push(x.clone()); }
    }
    app.audit.append(Event { user: &user.sub, role: &user.role, action: "db.set", kind: "write", target: "workspace/projects", detail: &format!("{} projects", out.len()), ok: true, ip, ..Default::default() });
    let mut next = data.clone();
    next.insert("list".into(), json!(out));
    app.store.set("workspace/projects", Some(&Value::Object(next)))
}

const PAGE_LOGIN: &str = include_str!("../pages/login.html");
const PAGE_SETUP: &str = include_str!("../pages/setup.html");
const PAGE_USERS: &str = include_str!("../pages/users.html");
const PAGE_AUDIT: &str = include_str!("../pages/audit.html");
const PAGE_NO_ACCESS: &str = include_str!("../pages/no-access.html");

fn esc(s: &str) -> String {
    s.chars().map(|c| match c { '&' => "&amp;".into(), '<' => "&lt;".into(), '>' => "&gt;".into(), '"' => "&quot;".into(), '\'' => "&#39;".into(), c => c.to_string() }).collect()
}

fn no_access(name: &str, why: &str) -> String {
    let msg = if !why.is_empty() { why.to_string() } else { format!("{} is not a project manager or part of management. Ask an Admin to give you access.", if name.is_empty() { "This account" } else { name }) };
    PAGE_NO_ACCESS.replace("\u{1}MSG\u{1}", &esc(&msg))
}

/// What every answer carries; HTML gets the Content Security Policy for exactly the scripts in it.
enum Body2 { Json(Value), Html(String), Text(String, &'static str), Bytes(Vec<u8>, &'static str), Empty }

fn send(cfg: &Config, code: u16, body: Body2, extra: Vec<(&'static str, String)>) -> Response {
    let mut r = Response::builder().status(StatusCode::from_u16(code).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR));
    let h = r.headers_mut().unwrap();
    h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    h.insert("x-frame-options", HeaderValue::from_static("DENY"));
    h.insert("referrer-policy", HeaderValue::from_static("same-origin"));
    h.insert("cache-control", HeaderValue::from_static("no-store"));
    let has_csp = extra.iter().any(|(k, _)| *k == "content-security-policy");
    let has_type = extra.iter().any(|(k, _)| *k == "content-type");
    for (k, v) in &extra {
        if let Ok(val) = HeaderValue::from_str(v) { h.append(*k, val); }
    }
    let bytes: Vec<u8> = match body {
        Body2::Json(v) => { h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json")); crate::js::js_json(&v).into_bytes() }
        Body2::Html(s) => {
            if !has_type { h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8")); }
            if !has_csp { if let Ok(v) = HeaderValue::from_str(&csp::build(&s, &cfg.connect_src)) { h.insert("content-security-policy", v); } }
            s.into_bytes()
        }
        Body2::Text(s, t) => { h.insert(header::CONTENT_TYPE, HeaderValue::from_static(t)); s.into_bytes() }
        Body2::Bytes(b, t) => { h.insert(header::CONTENT_TYPE, HeaderValue::from_static(t)); b }
        // an empty answer (a redirect) is an empty HTML page to the Node server, so it gets the same headers
        Body2::Empty => {
            if !has_type { h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8")); }
            if !has_csp { if let Ok(v) = HeaderValue::from_str(&csp::build("", &cfg.connect_src)) { h.insert("content-security-policy", v); } }
            Vec::new()
        }
    };
    r.body(Body::from(bytes)).unwrap()
}

fn json_err(cfg: &Config, f: Fail) -> Response {
    // the Node server answers {error} for thrown errors; a refusal with a code adds it
    let b = match f.code { Some(c) => json!({ "error": f.message, "code": c }), None => json!({ "error": f.message }) };
    send(cfg, f.status, Body2::Json(b), vec![])
}

/// The request body as JSON: empty is {}, more than `max` bytes is 413, anything unreadable is 400.
fn read_json(body: &Result<Bytes, ()>, max: usize) -> Result<Value, Fail> {
    let Ok(body) = body else { return Err(Fail::new(413, "Request too large")) };
    if body.len() > max { return Err(Fail::new(413, "Request too large")); }
    if body.is_empty() { return Ok(json!({})); }
    serde_json::from_slice(body).map_err(|_| Fail::new(400, "Bad JSON"))
}

fn same_origin(cfg: &Config, h: &HeaderMap) -> bool {
    let Some(o) = h.get(header::ORIGIN).and_then(|v| v.to_str().ok()) else { return true };
    let host = h.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
    o == cfg.base_url || o == format!("http://{host}") || o == format!("https://{host}")
}

fn mime(ext: &str) -> &'static str {
    match ext {
        "js" | "mjs" => "text/javascript", "css" => "text/css", "png" => "image/png", "svg" => "image/svg+xml",
        "webmanifest" => "application/manifest+json", "woff2" => "font/woff2", "woff" => "font/woff", "map" | "json" => "application/json",
        "webp" => "image/webp", "jpg" | "jpeg" => "image/jpeg", "wasm" => "application/wasm", "onnx" => "application/octet-stream",
        "txt" => "text/plain; charset=utf-8", _ => "application/octet-stream",
    }
}

/// path.normalize(path.join(appDir, p)): the request path as written (not decoded), never outside appDir.
fn app_file(app_dir: &Path, p: &str) -> Option<PathBuf> {
    let mut out = PathBuf::new();
    for c in Path::new(p.trim_start_matches('/')).components() {
        match c { Component::Normal(x) => out.push(x), Component::ParentDir => { if !out.pop() { return None; } } _ => {} }
    }
    if out.as_os_str().is_empty() { return None; }
    let f = app_dir.join(out);
    if f.is_file() { Some(f) } else { None }
}

pub async fn handle(State(app): State<Arc<App>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    let body = axum::body::to_bytes(body, 12_000_000 + 1).await.map_err(|_| ());
    let ip = peer.ip().to_string();
    match route(&app, &parts.method, parts.uri.path(), parts.uri.query().unwrap_or(""), &parts.headers, &body, &ip).await {
        Ok(r) => r,
        Err(f) => json_err(&app.cfg, f),
    }
}

fn log(app: &App, ip: &str, user: Option<&User>, sub_only: Option<&str>, action: &str, kind: &str, ok: bool, detail: &str) {
    let (u, r) = match (user, sub_only) { (Some(u), _) => (u.sub.clone(), u.role.clone()), (None, Some(s)) => (s.to_string(), String::new()), _ => (String::new(), String::new()) };
    app.audit.append(Event { user: &u, role: &r, action, kind, ok, detail, ip, ..Default::default() });
}

async fn route(app: &App, method: &Method, p: &str, query: &str, h: &HeaderMap, body: &Result<Bytes, ()>, ip: &str) -> Result<Response, Fail> {
    let cfg = &app.cfg;
    let auth = &app.auth;
    let post = method == Method::POST;
    let local = cfg.mode == "local";
    let cookie_header = h.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).collect::<Vec<_>>().join("; ");
    const GENERIC: &str = "Something went wrong on the server";

    // ---- sign-in routes (no session needed) ----
    if let (Some(oidc), "/auth/login") = (&app.oidc, p) {
        let sp = query_param(query, "silent");
        let silent = sp.as_deref() == Some("1") || (crate::auth::cookie_value(&cookie_header, "pmp_sso") == "1" && sp.as_deref() != Some("0"));
        let (url, pending) = oidc.login_url(cfg, &app.http, auth, silent).await.map_err(|e| if e.status == 0 { Fail::new(500, GENERIC) } else { e })?;
        return Ok(send(cfg, 302, Body2::Empty, vec![("location", url), ("set-cookie", auth.cookie(&pending, false, Some("pmp_oidc"), Some(600)))]));
    }
    if let (Some(oidc), "/auth/callback") = (&app.oidc, p) {
        let clear = auth.cookie("", true, Some("pmp_oidc"), None);
        let pend_raw = crate::auth::cookie_value(&cookie_header, "pmp_oidc");
        if let Some(err) = query_param(query, "error").filter(|e| !e.is_empty()) {
            let pend = auth.unsigned(&pend_raw);
            let silent = pend.as_ref().and_then(|p| p.get("silent")).map(truthy).unwrap_or(false);
            if silent && matches!(err.as_str(), "login_required" | "interaction_required" | "consent_required" | "account_selection_required") {
                return Ok(send(cfg, 302, Body2::Empty, vec![("location", "/auth/login?silent=0".into()), ("set-cookie", clear)]));
            }
            return Ok(send(cfg, 400, Body2::Html(no_access("", &format!("The identity provider returned: {err}"))), vec![("set-cookie", clear)]));
        }
        let code = query_param(query, "code").unwrap_or_else(|| "null".into());
        let state = query_param(query, "state");
        let (who, _) = match oidc.callback(cfg, &app.http, auth, &code, state.as_deref(), &pend_raw).await {
            Ok(w) => w,
            Err(e) => {
                app.audit.append(Event { action: "auth.login_failed", kind: "auth", ok: false, detail: &format!("sign-in: {}", e.message), ip, ..Default::default() });
                return Err(if e.status == 0 { Fail::new(500, GENERIC) } else { Fail::new(e.status, &e.message) });
            }
        };
        if who.role == "none" {
            log(app, ip, Some(&who), None, "auth.login_refused", "auth", false, "no role for this person");
            return Ok(send(cfg, 403, Body2::Html(no_access(&who.name, "")), vec![("set-cookie", clear)]));
        }
        log(app, ip, Some(&who), None, "auth.login", "auth", true, "company sign-in");
        return Ok(send(cfg, 302, Body2::Empty, vec![("location", "/".into()), ("set-cookie", clear), ("set-cookie", auth.cookie(&auth.sign_user(&who), false, None, None)), ("set-cookie", auth.cookie("1", false, Some("pmp_sso"), Some(30 * 86400)))]));
    }
    if p == "/auth/setup" && post && local {
        if !same_origin(cfg, h) { return Err(Fail::new(403, "Bad origin")); }
        if !auth.needs_setup() { return Err(Fail::new(403, "Already set up")); }
        let b = read_json(body, 12_000_000)?;
        let email = auth.add_user(b.get("email"), b.get("name"), b.get("password"), "admin")?;
        log(app, ip, Some(&User { sub: email.clone(), name: String::new(), role: "admin".into(), exp: String::new() }), None, "auth.setup", "auth", true, "first account created");
        let mut pl = Map::new();
        pl.insert("sub".into(), json!(email));
        pl.insert("name".into(), match b.get("name") { Some(v) if !js_text_or_empty(Some(v)).is_empty() => v.clone(), _ => json!(email) });
        pl.insert("role".into(), json!("admin"));
        return Ok(send(cfg, 200, Body2::Json(json!({ "ok": true })), vec![("set-cookie", auth.cookie(&auth.sign(pl, None), false, None, None))]));
    }
    if p == "/auth/login" && post && local {
        if !same_origin(cfg, h) { return Err(Fail::new(403, "Bad origin")); }
        let b = read_json(body, 12_000_000)?;
        let who = match auth.login(b.get("email"), b.get("password")) {
            Ok(w) => w,
            Err(e) => { let s = js_text_or_empty(b.get("email")).trim().to_lowercase(); log(app, ip, None, Some(&s), "auth.login_failed", "auth", false, &e.message); return Err(e); }
        };
        if who.role == "none" { log(app, ip, Some(&who), None, "auth.login_refused", "auth", false, "account has no access"); return Err(Fail::new(403, "Your account does not have access. Ask an Admin.")); }
        log(app, ip, Some(&who), None, "auth.login", "auth", true, "");
        return Ok(send(cfg, 200, Body2::Json(json!({ "ok": true })), vec![("set-cookie", auth.cookie(&auth.sign_user(&who), false, None, None))]));
    }
    if p == "/auth/logout" {
        if let Some(lu) = auth.user_from_cookie_header(&cookie_header) { log(app, ip, Some(&lu), None, "auth.logout", "auth", true, ""); }
        return Ok(send(cfg, 302, Body2::Empty, vec![("location", "/".into()), ("set-cookie", auth.cookie("", true, None, None)), ("set-cookie", auth.cookie("", true, Some("pmp_sso"), None))]));
    }
    if p == "/healthz" { return Ok(send(cfg, 200, Body2::Json(json!({ "ok": true })), vec![])); }

    let user = auth.user_from_cookie_header(&cookie_header);

    // ---- API ----
    if let Some(api) = p.strip_prefix("/api/") {
        let Some(user) = user else { return Err(Fail::new(401, "Sign in first")) };
        if !Auth::can_read(&user) { return Err(Fail::new(403, "Only project managers and management can use PM Pilot")); }
        if method != Method::GET && !same_origin(cfg, h) { return Err(Fail::new(403, "Bad origin")); }
        if api == "me" { return Ok(send(cfg, 200, Body2::Json(me(app, &user)), vec![])); }
        if api == "db/rev" { return Ok(send(cfg, 200, Body2::Json(json!({ "rev": app.store.rev() })), vec![])); }
        if let Some(op) = api.strip_prefix("db/") { return db_call(app, &user, method, op, query, body, ip); }
        if api == "access" && method == Method::GET { return Ok(send(cfg, 200, Body2::Json(access_view(app, &user)), vec![])); }
        if api == "access" && post {
            if !same_origin(cfg, h) { return Err(Fail::new(403, "Bad origin")); }
            let b = read_json(body, 12_000_000)?;
            let pid_v = b.get("pid");
            if b.get("action").and_then(|v| v.as_str()) != Some("members") || !pid_v.map(truthy).unwrap_or(false) { return Err(Fail::new(400, "Unknown action")); }
            let pid = crate::auth::js_text(pid_v);
            if !app.access.can_manage(&user, &pid) { return Err(Fail::coded(403, "Only the project owner or an Admin can change who is on a project", "blocked_by_policy")); }
            if app.access.get(&pid).is_none() { return Err(Fail::new(404, "No such project")); }
            let after = app.access.set_members(&app.store, auth, cfg.mode == "local", &pid, b.get("owners"), b.get("pms"), b.get("viewers"))?;
            let names = project_names(app);
            let target = names.get(&pid).map(|v| crate::auth::js_text(Some(v))).unwrap_or(pid.clone());
            let j = |k: &str| after[k].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", ")).unwrap_or_default();
            let detail = format!("owners: {} | PMs: {} | viewers: {}", j("owners"), j("pms"), j("viewers"));
            app.audit.append(Event { user: &user.sub, role: &user.role, action: "access.members", kind: "access", project: &pid, target: &target, detail: &detail, ok: true, ip });
            return Ok(send(cfg, 200, Body2::Json(access_view(app, &user)), vec![]));
        }
        if api == "users" && Auth::is_admin(&user) && local {
            if method == Method::GET { return Ok(send(cfg, 200, Body2::Json(json!({ "users": auth.list() })), vec![])); }
            let b = read_json(body, 12_000_000)?;
            let action = b.get("action").and_then(|v| v.as_str()).unwrap_or("");
            let email = js_text_or_empty(b.get("email"));
            let role = b.get("role").and_then(|v| v.as_str()).unwrap_or("").to_string();
            match action {
                "add" => { auth.add_user(b.get("email"), b.get("name"), b.get("password"), &role)?; }
                "role" => auth.set_role(&email, &role)?,
                "password" => auth.set_password(&email, b.get("password"))?,
                "remove" => auth.remove_user(&email)?,
                _ => return Err(Fail::new(400, "Unknown action")),
            }
            let detail = if action == "password" || role.is_empty() { String::new() } else { format!("role: {role}") };
            app.audit.append(Event { user: &user.sub, role: &user.role, action: &format!("user.{action}"), kind: "access", target: &email, detail: &detail, ok: true, ip, ..Default::default() });
            return Ok(send(cfg, 200, Body2::Json(json!({ "users": auth.list() })), vec![]));
        }
        if api == "approve" && post { return approve(app, &user, h, body, ip); }
        if api == "ai" && post {
            let b = read_json(body, 12_000_000)?;
            return match crate::ai::sample(cfg, &app.http, &b).await {
                Ok(v) => Ok(send(cfg, 200, Body2::Json(v), vec![])),
                Err(e) => Ok(json_err(cfg, e)),
            };
        }
        if let Some(tool) = api.strip_prefix("mcp/").filter(|_| post) { return mcp(app, &user, &format!("/api/mcp/{tool}"), h, body, ip).await; }
        if api == "audit" && post { return audit_event(app, &user, h, body, ip); }
        if api == "audit" && method == Method::GET { return audit_read(app, &user, query, ip); }
        return Err(Fail::new(404, "Not found"));
    }

    // ---- the app ----
    let user = match user {
        Some(u) if Auth::can_read(&u) => u,
        _ if !local => return Ok(send(cfg, 302, Body2::Empty, vec![("location", "/auth/login".into())])),
        Some(u) => return Ok(send(cfg, 403, Body2::Html(no_access(&u.name, "")), vec![])),
        None => {
        if auth.needs_setup() { return Ok(send(cfg, 200, Body2::Html(PAGE_SETUP.into()), vec![])); }
        let lf = cfg.app_dir.join("login.html");
        if let Ok(lp) = std::fs::read_to_string(&lf) { return Ok(send(cfg, 200, Body2::Html(lp), vec![])); }
        return Ok(send(cfg, 200, Body2::Html(PAGE_LOGIN.into()), vec![]));
        }
    };
    if p == "/door.js" {
        let shim = std::fs::read_to_string(&cfg.shim_file).map_err(|_| Fail::new(500, "Something went wrong on the server"))?;
        let js = format!("window.__PMP_ME={};\n{shim}", me(app, &user).to_string().replace('<', "\\u003c"));
        return Ok(send(cfg, 200, Body2::Text(js, "text/javascript; charset=utf-8"), vec![]));
    }
    if p == "/" || p == "/index.html" {
        let html = std::fs::read_to_string(cfg.app_dir.join("index.html")).map_err(|_| Fail::new(500, "Something went wrong on the server"))?;
        let tag = "<script src=\"/door.js\"></script>";
        let page = match html.to_ascii_lowercase().find("<script") { Some(i) => format!("{}{}{}", &html[..i], tag, &html[i..]), None => format!("{html}{tag}") };
        return Ok(send(cfg, 200, Body2::Html(page), vec![]));
    }
    if p == "/users" && Auth::is_admin(&user) && local { return Ok(send(cfg, 200, Body2::Html(PAGE_USERS.into()), vec![])); }
    if p == "/audit" && Auth::is_admin(&user) { return Ok(send(cfg, 200, Body2::Html(PAGE_AUDIT.into()), vec![])); }
    match app_file(&cfg.app_dir, p) {
        Some(f) => {
            let ext = f.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
            let bytes = std::fs::read(&f).map_err(|_| Fail::new(500, "Something went wrong on the server"))?;
            Ok(send(cfg, 200, Body2::Bytes(bytes, mime(&ext)), vec![]))
        }
        None => Ok(send(cfg, 404, Body2::Text("Not found".into(), "text/plain"), vec![])),
    }
}

/// ?path= from the address, decoded as URLSearchParams does
fn query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if decode(k) == key { return Some(decode(v)); }
    }
    None
}
fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'+' { out.push(b' '); i += 1; continue; }
        if b[i] == b'%' && i + 2 < b.len() + 0 + 1 && i + 2 <= b.len() - 1 {
            if let Ok(x) = u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("zz"), 16) { out.push(x); i += 3; continue; }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// /api/db/<op>: get, set, update, add, delete, query, with the access rules and audit lines of the Node server
fn db_call(app: &App, user: &User, method: &Method, op: &str, query: &str, body: &Result<Bytes, ()>, ip: &str) -> Result<Response, Fail> {
    let cfg = &app.cfg;
    let is_write = matches!(op, "set" | "update" | "add" | "delete");
    let b = if method == Method::POST { read_json(body, 12_000_000)? } else { json!({}) };
    let dp = query_param(query, "path").filter(|s| !s.is_empty()).unwrap_or_else(|| js_text_or_empty(b.get("path")));
    if !matches!(op, "get" | "set" | "update" | "add" | "delete" | "query") { return Err(Fail::new(404, "Unknown db call")); }
    crate::store::clean(&dp)?;
    let cls = access::classify(&dp);
    // a brand-new project: the first PM to write into an unused project id becomes its owner
    if let Kind::Project { pid, .. } = &cls {
        if is_write && !app.access.has(pid) && Auth::can_write(user) && !app.store.has_prefix(&format!("projects/{pid}"))? { app.access.register(&app.store, pid, &user.sub); }
    }
    let where_ = match &cls { Kind::Project { pid, .. } => pid.clone(), _ => String::new() };
    // String(dp).replace(/^projects\/[^/]+\//, '')
    let tgt = match dp.strip_prefix("projects/") { Some(rest) => match rest.find('/') { Some(k) if k > 0 => rest[k + 1..].to_string(), _ => dp.clone() }, None => dp.clone() };
    if let Some((status, error, code)) = access::check(&app.access, user, &dp, is_write) {
        if matches!(cls, Kind::Project { .. } | Kind::Company) || is_write {
            app.audit.append(Event { user: &user.sub, role: &user.role, action: &format!("denied.db.{op}"), kind: "denied", project: &where_, target: &tgt, detail: error, ok: false, ip });
        }
        let body = match code { Some(c) => json!({ "error": error, "code": c }), None => json!({ "error": error }) };
        return Ok(send(cfg, status, Body2::Json(body), vec![]));
    }
    let wrote = |out: Value, bytes: usize| -> Response {
        app.audit.append(Event { user: &user.sub, role: &user.role, action: &format!("db.{op}"), kind: "write", project: &where_, target: &tgt, detail: &if bytes > 0 { format!("{bytes} bytes") } else { String::new() }, ok: true, ip });
        send(cfg, 200, Body2::Json(out), vec![])
    };
    // JSON.stringify(data).length, in UTF-16 units
    let size = |v: Option<&Value>| v.map(|v| v.to_string().encode_utf16().count()).unwrap_or(0);
    if let Kind::List = cls {
        if op == "get" { return Ok(send(cfg, 200, Body2::Json(list_read(app, user)?), vec![])); }
        if op == "set" { return Ok(send(cfg, 200, Body2::Json(list_write(app, user, b.get("data"), ip)?), vec![])); }
        return Err(Fail::new(403, "The project list can only be read or saved as a whole"));
    }
    Ok(match op {
        "get" => send(cfg, 200, Body2::Json(app.store.get(&dp)?), vec![]),
        "set" => wrote(app.store.set(&dp, b.get("data"))?, size(b.get("data"))),
        "update" => wrote(app.store.update(&dp, b.get("data"))?, size(b.get("data"))),
        "add" => wrote(app.store.add(&dp, b.get("data"))?, size(b.get("data"))),
        "delete" => wrote(app.store.delete(&dp)?, 0),
        _ => send(cfg, 200, Body2::Json(json!({ "rows": app.store.query(&dp, b.get("query"))? })), vec![]),
    })
}


fn header_project(app: &App, user: &User, h: &HeaderMap) -> (String, String) {
    let hp: String = h.get("x-pmp-project").and_then(|v| v.to_str().ok()).map(|s| String::from_utf16_lossy(&s.encode_utf16().take(80).collect::<Vec<_>>())).unwrap_or_default();
    let proj = if !hp.is_empty() && app.access.can_read(user, &hp) { hp.clone() } else { String::new() };
    (hp, proj)
}
fn ev<'a>(user: &'a User, ip: &'a str, action: &'a str, kind: &'a str) -> Event<'a> { Event { user: &user.sub, role: &user.role, action, kind, ok: true, ip, ..Default::default() } }

/// the app asks for a one-time approval token when the PM presses approve, publish or push
fn approve(app: &App, user: &User, h: &HeaderMap, body: &Result<Bytes, ()>, ip: &str) -> Result<Response, Fail> {
    let cfg = &app.cfg;
    if !same_origin(cfg, h) { return Err(Fail::new(403, "Bad origin")); }
    if !Auth::can_write(user) { return Err(Fail::coded(403, "Management has view-only access", "blocked_by_policy")); }
    let b = read_json(body, 200_000)?;
    if b.is_null() { return Err(Fail::new(500, "Something went wrong on the server")); }
    let (_, proj) = header_project(app, user, h);
    let items: Vec<Value> = b.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    match app.approvals.issue(user, &items) {
        Ok(r) => {
            let mut tools: Vec<String> = vec![];
            for i in &items { let t = js_text(i.get("tool")); if !tools.contains(&t) { tools.push(t); } }
            let list = tools.join(", ");
            let detail = format!("{} item(s): {}", r["items"], String::from_utf16_lossy(&list.encode_utf16().take(200).collect::<Vec<_>>()));
            app.audit.append(Event { project: &proj, detail: &detail, ..ev(user, ip, "approval.issued", "approval") });
            Ok(send(cfg, 200, Body2::Json(r), vec![]))
        }
        Err(e) => Err(Fail::new(e.status, &e.message)),
    }
}

async fn mcp(app: &App, user: &User, p: &str, h: &HeaderMap, body: &Result<Bytes, ()>, ip: &str) -> Result<Response, Fail> {
    let cfg = &app.cfg;
    let tool = percent_decode(&p[9..]).ok_or_else(|| Fail::new(500, "Something went wrong on the server"))?;
    let writes = crate::approvals::is_write(&tool);
    let (_, proj) = header_project(app, user, h);
    let input = read_json(body, 12_000_000)?;
    if input.is_null() { return Err(Fail::new(500, "Something went wrong on the server")); }
    let tv = ["issueIdOrKey", "pageId", "projectKey", "projectGid", "workspaceGid", "spaceId"].iter().filter_map(|k| input.get(*k)).find(|v| truthy(v)).cloned();
    let tgt = match tv { Some(v) => js_text(Some(&v)), None => if input.get("jql").map(truthy).unwrap_or(false) { "search".into() } else { String::new() } };
    let denied = format!("denied.jira.{tool}");
    if writes && !Auth::can_write(user) {
        app.audit.append(Event { ok: false, project: &proj, target: &tgt, detail: "view-only role", ..ev(user, ip, &denied, "denied") });
        return Err(Fail::coded(403, "Management has view-only access", "blocked_by_policy"));
    }
    if writes {
        let why = crate::allow::check(&tool, &input, &app.store, &proj);
        let fail = |code: &str, msg: &str| { app.audit.append(Event { ok: false, project: &proj, target: &tgt, detail: msg, ..ev(user, ip, &denied, "denied") }); Err(Fail::coded(403, msg, code)) };
        if !why.is_empty() { return fail("not_allowed", &why); }
        let token = h.get("x-pmp-approval").and_then(|v| v.to_str().ok()).unwrap_or("");
        if !app.approvals.consume(user, token, &tool, &crate::approvals::hash_of(&tool, &input)) { return fail("not_approved", "This action wasn't approved. Press the approve button in PM Pilot and try again."); }
    }
    let is_asana = tool.starts_with("getAsana");
    let ns = if is_asana { "asana." } else if tool.contains("Confluence") { "confluence." } else { "jira." };
    let action = format!("{ns}{tool}");
    let kind = if writes { "write" } else { "read" };
    let out = if is_asana { crate::asana::call_tool(cfg, &app.http, &tool, &input).await } else { crate::jira::call_tool(cfg, &app.http, &tool, &input).await };
    match out {
        Ok(v) => { app.audit.append(Event { project: &proj, target: &tgt, ..ev(user, ip, &action, kind) }); Ok(send(cfg, 200, Body2::Json(v), vec![])) }
        Err(e) => {
            app.audit.append(Event { ok: false, project: &proj, target: &tgt, detail: &e.message, ..ev(user, ip, &action, kind) });
            Err(Fail::coded(e.status, &e.message, e.code.as_deref().unwrap_or("tool_error")))
        }
    }
}

/// decodeURIComponent; None where JavaScript throws (a broken % sequence or bytes that are not UTF-8)
fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hx = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hx, 16).ok()?);
            i += 3;
        } else { out.push(b[i]); i += 1; }
    }
    String::from_utf8(out).ok()
}

/// events from the browser: the server adds who and when, so a person cannot sign someone else's name or backdate a line
fn audit_event(app: &App, user: &User, h: &HeaderMap, body: &Result<Bytes, ()>, ip: &str) -> Result<Response, Fail> {
    let cfg = &app.cfg;
    if !same_origin(cfg, h) { return Err(Fail::new(403, "Bad origin")); }
    let b = read_json(body, 20_000)?;
    if b.is_null() { return Err(Fail::new(500, "Something went wrong on the server")); }
    {
        let now = chrono::Utc::now().timestamp_millis();
        let mut rate = app.audit_rate.lock().unwrap();
        let mut t = rate.get(&user.sub).cloned().unwrap_or((0, now));
        if now - t.1 > 60_000 { t = (0, now); }
        t.0 += 1;
        let over = t.0 > 240;
        if over { if rate.contains_key(&user.sub) { rate.insert(user.sub.clone(), t); } return Err(Fail::new(429, "Too many events. Slow down.")); }
        rate.insert(user.sub.clone(), t);
    }
    let cut = |v: Option<&Value>, n: usize| String::from_utf16_lossy(&js_text_or_empty(v).encode_utf16().take(n).collect::<Vec<_>>());
    let pid = cut(b.get("project"), 80);
    if !pid.is_empty() && !app.access.can_read(user, &pid) { return Err(Fail::coded(403, "You are not on this project", "not_a_member")); }
    const KINDS: [&str; 11] = ["jira", "charter", "closure", "team", "risk", "file", "settings", "project", "ai", "email", "confluence"];
    let kind_in = js_text(b.get("kind"));
    let kind = if KINDS.contains(&kind_in.as_str()) { kind_in } else { "client".to_string() };
    let action = cut(b.get("action"), 200);
    let detail = cut(b.get("detail"), 400);
    if action.is_empty() { return Err(Fail::new(400, "An event needs an action")); }
    let name = match b.get("event").filter(|v| truthy(v)) {
        Some(e) => { let t: String = js_text(Some(e)).chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-')).collect(); t.chars().take(40).collect::<String>() }
        None => kind.clone(),
    };
    let full = if detail.is_empty() { action.clone() } else { format!("{action} - {detail}") };
    let target = cut(b.get("target"), 240);
    let rec = app.audit.append(Event { project: &pid, target: &target, detail: &full, ok: b.get("ok") != Some(&json!(false)), ..ev(user, ip, &format!("client.{name}"), &kind) });
    let who = if user.name.is_empty() { user.sub.clone() } else { user.name.clone() };
    // the project's own activity list (what Project settings shows) is written here too
    let mut id = json!("");
    if !pid.is_empty() && b.get("activity") != Some(&json!(false)) && app.access.can_write(user, &pid) {
        let doc = json!({ "at": rec["at"], "who": who, "by": user.sub, "action": action, "detail": detail, "kind": kind, "via": "server" });
        id = app.store.add(&format!("projects/{pid}/activity"), Some(&doc))?.get("id").cloned().unwrap_or(json!(""));
    }
    Ok(send(cfg, 200, Body2::Json(json!({ "ok": true, "id": id, "at": rec["at"], "who": who })), vec![]))
}

/// only an Admin reads, filters, verifies and exports the audit log
fn audit_read(app: &App, user: &User, query: &str, ip: &str) -> Result<Response, Fail> {
    let cfg = &app.cfg;
    if !Auth::is_admin(user) { return Err(Fail::coded(403, "Only an Admin can read the audit log", "blocked_by_policy")); }
    // Object.fromEntries(searchParams): the last value of a name wins
    let mut f: Vec<(String, String)> = vec![];
    for pair in query.split('&').filter(|x| !x.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let (k, v) = (decode(k), decode(v));
        match f.iter_mut().find(|(x, _)| *x == k) { Some(e) => e.1 = v, None => f.push((k, v)) }
    }
    let rows = app.audit.read(&f);
    let fmt = f.iter().find(|(k, _)| k == "format").map(|(_, v)| v.clone()).unwrap_or_default();
    let detail = format!("{}, {} lines", if fmt.is_empty() { "screen" } else { &fmt }, rows.len());
    app.audit.append(Event { detail: &detail, ..ev(user, ip, if fmt.is_empty() { "audit.view" } else { "audit.export" }, "audit") });
    if fmt == "csv" { return Ok(send(cfg, 200, Body2::Text(crate::audit::csv(&rows), "text/csv; charset=utf-8"), vec![("content-disposition", "attachment; filename=\"pm-pilot-audit.csv\"".into())])); }
    if fmt == "json" { return Ok(send(cfg, 200, Body2::Text(crate::auth::pretty1(&Value::Array(rows)), "application/json"), vec![("content-disposition", "attachment; filename=\"pm-pilot-audit.json\"".into())])); }
    Ok(send(cfg, 200, Body2::Json(json!({ "rows": rows, "integrity": app.audit.verify() })), vec![]))
}
