//! Asana through its REST API, the same as server/lib/asana.js. READ ONLY: there is no write call here.
//! The app asks for a project and gets its tasks back in the shape Jira's issues have, so one mapping page and one sync
//! serve both tools. Sign-in is a personal access token held on the server (ASANA_TOKEN); it never reaches the browser.

use serde_json::{json, Map, Value};

use crate::auth::{js_text, js_text_or_empty};
use crate::config::Config;
use crate::http::Fail;
use crate::js::{encode_uri_component as enc, js_key_order, or, truthy};

struct Client<'a> { base: String, token: String, http: &'a reqwest::Client }

fn client<'a>(cfg: &Config, http: &'a reqwest::Client) -> Result<Client<'a>, Fail> {
    if cfg.asana_token.is_empty() { return Err(Fail::coded(503, "Asana is not connected: set ASANA_TOKEN on the server.", "server_not_connected")); }
    let base = if cfg.asana_base.is_empty() { "https://app.asana.com/api/1.0".to_string() } else { cfg.asana_base.clone() };
    let base = base.strip_suffix('/').map(|s| s.to_string()).unwrap_or(base);
    Ok(Client { base, token: cfg.asana_token.clone(), http })
}

impl Client<'_> {
    async fn get(&self, p: &str) -> Result<Value, Fail> {
        let r = self.http.get(format!("{}{p}", self.base)).header("authorization", format!("Bearer {}", self.token)).header("accept", "application/json")
            .send().await.map_err(|_| Fail::coded(500, "fetch failed", "tool_error"))?;
        let status = r.status().as_u16();
        let t = r.text().await.unwrap_or_default();
        let j: Value = if t.is_empty() { json!({}) } else { serde_json::from_str(&t).unwrap_or_else(|_| json!({})) };
        if status == 401 || status == 403 { return Err(Fail::coded(502, &format!("Asana refused the sign-in ({status}). Check the access token."), "needs_reauth")); }
        if status == 429 { return Err(Fail::coded(502, "Asana says too many requests. Try again in a minute.", "rate_limited")); }
        if !(200..300).contains(&status) {
            let m = j.get("errors").filter(|e| truthy(e)).and_then(|e| e.get(0)).filter(|e| truthy(e)).and_then(|e| e.get("message")).filter(|m| truthy(m));
            return Err(Fail::coded(502, &m.map(|m| js_text(Some(m))).unwrap_or_else(|| format!("Asana returned {status}")), "tool_error"));
        }
        Ok(j)
    }

    /// follows next_page, up to max rows
    async fn list(&self, p: &str, max: f64) -> Result<(Vec<Value>, bool), Fail> {
        let mut out: Vec<Value> = vec![];
        let mut off: Option<Value> = None;
        let mut n = 0;
        while n < 20 && (out.len() as f64) < max {
            let q = match &off { Some(o) if truthy(o) => format!("{}offset={}", if p.contains('?') { "&" } else { "?" }, enc(&js_text(Some(o)))), _ => String::new() };
            let j = self.get(&format!("{p}{q}")).await?;
            if let Some(a) = j.get("data").and_then(|d| d.as_array()) { out.extend(a.iter().cloned()); }
            off = j.get("next_page").filter(|x| truthy(x)).map(|np| np.get("offset").cloned().unwrap_or(Value::Null));
            if !off.as_ref().map(truthy).unwrap_or(false) { break; }
            n += 1;
        }
        let more = off.as_ref().map(truthy).unwrap_or(false) || (out.len() as f64) > max;
        let cut = js_slice_end(out.len(), max);
        out.truncate(cut);
        Ok((out, more))
    }
}

/// where Array.prototype.slice(0, end) stops
fn js_slice_end(len: usize, end: f64) -> usize {
    if end.is_nan() { return 0; }
    let e = end.trunc();
    if e < 0.0 { (len as f64 + e).max(0.0) as usize } else { (e as usize).min(len) }
}

/// JavaScript's unary + on a JSON value
fn to_number(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => if *b { 1.0 } else { 0.0 },
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => { let t = s.trim(); if t.is_empty() { 0.0 } else { t.parse::<f64>().ok().filter(|_| !t.contains(|c: char| c.is_ascii_alphabetic() && c != 'e' && c != 'E')).unwrap_or(f64::NAN) } }
        Some(Value::Array(a)) => if a.is_empty() { 0.0 } else if a.len() == 1 { to_number(Some(&Value::String(js_text(Some(&a[0]))))) } else { f64::NAN },
        Some(Value::Object(_)) => f64::NAN,
    }
}
fn num(x: f64) -> Value { if x.is_finite() && x.fract() == 0.0 && x.abs() < 9.0e15 { json!(x as i64) } else if x.is_finite() { json!(x) } else { Value::Null } }

fn gid_ok(v: Option<&Value>) -> bool { let s = js_text_or_empty(v); (1..=24).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()) }
fn need(v: Option<&Value>, what: &str) -> Result<String, Fail> { if gid_ok(v) { Ok(js_text(v)) } else { Err(Fail::coded(400, &format!("{what} is needed"), "tool_error")) } }
fn utf16_cut(s: &str, n: usize) -> String { String::from_utf16_lossy(&s.encode_utf16().take(n).collect::<Vec<_>>()) }
fn day(v: Option<&Value>) -> String { match v { Some(x) if truthy(x) => utf16_cut(&js_text(Some(x)), 10), _ => String::new() } }
fn s(v: Option<&Value>) -> String { js_text_or_empty(v) }
fn arr(v: Option<&Value>) -> Vec<Value> { v.filter(|x| truthy(x)).and_then(|x| x.as_array()).cloned().unwrap_or_default() }
fn eqv(a: Option<&Value>, b: Option<&Value>) -> bool { match (a, b) { (None, None) => true, (Some(x), Some(y)) => x == y, _ => false } }

fn name_hint(name: &str) -> &'static str {
    let l = name.to_lowercase();
    let is = |xs: &[&str]| xs.contains(&l.as_str());
    if is(&["done", "complete", "completed", "closed", "shipped", "released", "finished", "resolved"]) { return "Done"; }
    if is(&["to do", "todo", "backlog", "new", "not started", "planned", "up next", "idea", "ideas", "triage", "open"]) { return "To Do"; }
    if is(&["doing", "in progress", "wip", "started", "working", "active", "in development", "in dev", "building"]) { return "In Progress"; }
    if ["review", "qa", "uat", "testing", "approval"].iter().any(|x| l.contains(x)) { return "In Review"; }
    if ["blocked", "on hold", "waiting", "stuck", "paused"].iter().any(|x| l.contains(x)) { return "Blocked"; }
    ""
}
fn subtype(v: Option<&Value>) -> Option<&'static str> { match v.and_then(|x| x.as_str()) { Some("default_task") => Some("Task"), Some("milestone") => Some("Milestone"), Some("approval") => Some("Approval"), _ => None } }
fn field_type(v: Option<&Value>) -> &'static str {
    match v.and_then(|x| x.as_str()) { Some("text") | Some("reference") | Some("custom_id") => "string", Some("number") | Some("formula") => "number", Some("enum") => "option", Some("multi_enum") => "array", Some("date") => "date", Some("people") => "user", _ => "string" }
}
const TASK_FIELDS: &str = "name,completed,completed_at,due_on,start_on,modified_at,notes,resource_subtype,permalink_url,estimated_minutes,actual_time_minutes,assignee.name,assignee.email,tags.name,parent.gid,dependencies.gid,memberships.project.gid,memberships.section.name,custom_fields.gid,custom_fields.name,custom_fields.resource_subtype,custom_fields.display_value,custom_fields.number_value,custom_fields.text_value,custom_fields.date_value,custom_fields.enum_value.name,custom_fields.multi_enum_values.name,custom_fields.people_value.name";

/// one custom field value as a plain value the mapping page can show and the sync can read (None is null)
fn cf_value(c: &Value) -> Value {
    if !truthy(c) { return Value::Null; }
    let t = c.get("resource_subtype").and_then(|x| x.as_str()).unwrap_or("");
    match t {
        "number" | "formula" => match c.get("number_value") { None | Some(Value::Null) => Value::Null, Some(v) => v.clone() },
        "enum" => match c.get("enum_value").filter(|v| truthy(v)) { Some(e) => obj(&[("name", e.get("name"))]), None => Value::Null },
        "multi_enum" => { let a = arr(c.get("multi_enum_values")); if a.is_empty() { Value::Null } else { Value::Array(a.iter().map(|x| x.get("name").cloned().unwrap_or(Value::Null)).collect()) } }
        "date" => match c.get("date_value").filter(|v| truthy(v)) { Some(d) => json!(day(Some(or(d.get("date"), d.get("date_time").unwrap_or(&Value::Null))))), None => Value::Null },
        "people" => { let a = arr(c.get("people_value")); if a.is_empty() { Value::Null } else { obj(&[("displayName", a[0].get("name"))]) } }
        _ => { let v = or(c.get("text_value"), or(c.get("display_value"), &Value::Null)); if truthy(v) { v.clone() } else { Value::Null } }
    }
}

/// an object literal whose undefined members JSON.stringify leaves out
fn obj(items: &[(&str, Option<&Value>)]) -> Value { let mut m = Map::new(); for (k, v) in items { if let Some(v) = v { m.insert(k.to_string(), (*v).clone()); } } Value::Object(m) }

pub async fn call_tool(cfg: &Config, http: &reqwest::Client, tool: &str, input: &Value) -> Result<Value, Fail> {
    let i = if truthy(input) { input.clone() } else { json!({}) };
    let payload = match tool {
        "getAsanaWorkspaces" => {
            let (rows, _) = client(cfg, http)?.list("/workspaces?limit=100&opt_fields=name", 100.0).await?;
            json!({ "workspaces": rows.iter().map(|w| { let mut m = Map::new(); m.insert("gid".into(), json!(js_text(w.get("gid")))); if let Some(n) = w.get("name") { m.insert("name".into(), n.clone()); } Value::Object(m) }).collect::<Vec<_>>() })
        }
        "getAsanaProjects" => {
            let c = client(cfg, http)?; let ws = need(i.get("workspaceGid"), "A workspace")?;
            let (rows, more) = c.list(&format!("/projects?workspace={ws}&archived=false&limit=100&opt_fields=name,archived,color"), 300.0).await?;
            json!({ "projects": rows.iter().filter(|p| !p.get("archived").map(truthy).unwrap_or(false)).map(|p| { let mut m = Map::new(); m.insert("gid".into(), json!(js_text(p.get("gid")))); if let Some(n) = p.get("name") { m.insert("name".into(), n.clone()); } Value::Object(m) }).collect::<Vec<_>>(), "more": more })
        }
        "getAsanaProjectData" => project_data(&client(cfg, http)?, &i).await?,
        _ => return Err(Fail::coded(404, &format!("This build does not support the tool \"{tool}\""), "not_in_manifest")),
    };
    Ok(json!({ "payload": payload }))
}

/// One project, read only, as Jira-shaped issues: status from the Status field or the board section, people, dates, custom fields, dependencies.
async fn project_data(c: &Client<'_>, i: &Value) -> Result<Value, Fail> {
    let pid = need(i.get("projectGid"), "A project")?;
    let mt = to_number(i.get("maxTasks"));
    let max = (if mt.is_nan() || mt == 0.0 { 300.0 } else { mt }).min(500.0);
    let pj = c.get(&format!("/projects/{pid}?opt_fields=name,custom_field_settings.custom_field.gid,custom_field_settings.custom_field.name,custom_field_settings.custom_field.resource_subtype")).await?;
    let proj = pj.get("data").filter(|d| truthy(d)).cloned().unwrap_or_else(|| json!({}));
    let cf: Vec<Value> = arr(proj.get("custom_field_settings")).iter().filter_map(|x| x.get("custom_field").filter(|v| truthy(v)).cloned()).collect();
    let (tasks, more) = c.list(&format!("/tasks?project={pid}&limit=100&opt_fields={TASK_FIELDS}"), max).await?;

    // where does status come from? an enum field called Status when most tasks use it, otherwise the board section
    let is_enum_named = |c: &Value, n: &str| s(c.get("name")).to_lowercase() == n && c.get("resource_subtype").and_then(|x| x.as_str()) == Some("enum");
    let stf = cf.iter().find(|c| is_enum_named(c, "status")).cloned();
    let cfs_of = |t: &Value| arr(t.get("custom_fields"));
    let st_use = stf.as_ref().map(|f| tasks.iter().filter(|t| cfs_of(t).iter().any(|c| eqv(c.get("gid"), f.get("gid")) && c.get("enum_value").map(truthy).unwrap_or(false))).count()).unwrap_or(0);
    let use_field = stf.is_some() && !tasks.is_empty() && (st_use as f64) / (tasks.len() as f64) >= 0.5;
    let sec_of = |t: &Value| -> String {
        let m = arr(t.get("memberships")).into_iter().find(|x| x.get("project").map(truthy).unwrap_or(false) && js_text(x["project"].get("gid")) == pid);
        let name = m.as_ref().and_then(|m| m.get("section").filter(|v| truthy(v))).and_then(|sct| sct.get("name")).filter(|v| truthy(v)).map(|v| js_text(Some(v)));
        name.unwrap_or_else(|| "Untitled section".into())
    };
    let status_of = |t: &Value| -> String {
        if use_field {
            let f = stf.as_ref().unwrap();
            let c = cfs_of(t).into_iter().find(|x| eqv(x.get("gid"), f.get("gid")));
            return c.as_ref().and_then(|c| c.get("enum_value").filter(|v| truthy(v))).and_then(|e| e.get("name")).filter(|v| truthy(v)).map(|v| js_text(Some(v))).unwrap_or_else(|| "No status".into());
        }
        sec_of(t)
    };
    let done = |t: &Value| t.get("completed").map(truthy).unwrap_or(false);

    // Asana has no status categories. A status is Done when 80% or more of its tasks are completed; otherwise the app suggests by the name.
    let mut by: Vec<(String, (u64, u64))> = vec![];
    for t in &tasks {
        let n = status_of(t);
        let pos = match by.iter().position(|(k, _)| *k == n) { Some(p) => p, None => { by.push((n, (0, 0))); by.len() - 1 } };
        by[pos].1 .0 += 1;
        if done(t) { by[pos].1 .1 += 1; }
    }
    let by = js_key_order(by);
    let done_st: Vec<String> = by.iter().filter(|(_, (n, c))| *n >= 1 && (*c as f64) / (*n as f64) >= 0.8).map(|(k, _)| k.clone()).collect();
    let is_done_st = |n: &str| done_st.iter().any(|x| x == n);
    let mut statuses: Vec<Value> = by.iter().map(|(name, (n, c))| json!({ "name": name, "cat": if is_done_st(name) { "done" } else { "" }, "n": n, "completed": c, "hint": if is_done_st(name) { "" } else { name_hint(name) } })).collect();
    let extra = tasks.iter().filter(|t| done(t) && !is_done_st(&status_of(t))).count();
    if extra > 0 { statuses.push(json!({ "name": "Completed", "cat": "done", "n": extra, "completed": extra, "hint": "", "synthetic": true })); }

    // a Priority field is Priority; the Status field is already the status
    let prf = cf.iter().find(|c| is_enum_named(c, "priority")).cloned();
    let mut cf_ids: Vec<(String, Value)> = vec![];
    for c in &cf {
        if let Some(f) = &stf { if eqv(c.get("gid"), f.get("gid")) && use_field { continue; } }
        if let Some(f) = &prf { if eqv(c.get("gid"), f.get("gid")) { continue; } }
        let k = js_text(c.get("gid"));
        match cf_ids.iter_mut().find(|(x, _)| *x == k) { Some(e) => e.1 = c.clone(), None => cf_ids.push((k, c.clone())) }
    }
    let cf_ids = js_key_order(cf_ids);
    let mut people: Vec<(String, Value)> = vec![];
    let (mut any_start, mut any_time, mut any_dep, mut any_pri, mut any_par) = (0, 0, 0, 0, 0);
    let mut issues: Vec<Value> = vec![];
    for t in &tasks {
        let own = t.get("assignee").filter(|v| truthy(v));
        let st = status_of(t);
        let completed = done(t);
        let mut status = Map::new();
        status.insert("name".into(), json!(if completed && !is_done_st(&st) { "Completed".to_string() } else { st.clone() }));
        let key = if completed || is_done_st(&st) { "done" } else { "" };
        if !(!completed && key.is_empty()) { status.insert("statusCategory".into(), json!({ "key": key })); }
        let has_parent = t.get("parent").map(truthy).unwrap_or(false);
        let mut f = Map::new();
        f.insert("summary".into(), or(t.get("name"), &json!("")).clone());
        f.insert("status".into(), Value::Object(status));
        f.insert("issuetype".into(), json!({ "name": if has_parent { "Subtask" } else { subtype(t.get("resource_subtype")).unwrap_or("Task") }, "hierarchyLevel": 0, "subtask": has_parent }));
        f.insert("assignee".into(), match own { Some(o) => obj(&[("displayName", o.get("name")), ("emailAddress", Some(or(o.get("email"), &json!("")))), ("accountId", Some(&json!(js_text_or_empty(o.get("gid")))))]), None => Value::Null });
        f.insert("duedate".into(), json!(day(t.get("due_on"))));
        f.insert("updated".into(), or(t.get("modified_at"), &json!("")).clone());
        f.insert("resolutiondate".into(), or(t.get("completed_at"), &json!("")).clone());
        f.insert("description".into(), json!(utf16_cut(&js_text(Some(or(t.get("notes"), &json!("")))), 500)));
        f.insert("labels".into(), Value::Array(arr(t.get("tags")).iter().map(|x| x.get("name").cloned().unwrap_or(Value::Null)).collect()));
        if t.get("start_on").map(truthy).unwrap_or(false) { f.insert("start_on".into(), json!(day(t.get("start_on")))); any_start += 1; }
        let est = t.get("estimated_minutes").filter(|v| truthy(v)); let act = t.get("actual_time_minutes").filter(|v| truthy(v));
        if est.is_some() || act.is_some() {
            let m = |v: Option<&Value>| num(v.map(|x| to_number(Some(x))).unwrap_or(0.0) * 60.0);
            f.insert("timetracking".into(), json!({ "originalEstimateSeconds": m(est), "timeSpentSeconds": m(act) }));
            any_time += 1;
        }
        let deps = arr(t.get("dependencies"));
        if !deps.is_empty() {
            f.insert("issuelinks".into(), Value::Array(deps.iter().map(|d| json!({ "type": { "name": "Blocks", "inward": "is blocked by", "outward": "blocks" }, "inwardIssue": { "key": js_text(d.get("gid")) } })).collect()));
            any_dep += 1;
        }
        if has_parent { f.insert("parent".into(), json!({ "key": js_text(t["parent"].get("gid")) })); any_par += 1; }
        if let Some(pf) = &prf {
            if let Some(c) = cfs_of(t).into_iter().find(|x| eqv(x.get("gid"), pf.get("gid"))) {
                if let Some(e) = c.get("enum_value").filter(|v| truthy(v)) { f.insert("priority".into(), obj(&[("name", e.get("name"))])); any_pri += 1; }
            }
        }
        for c in cfs_of(t) {
            let k = js_text(c.get("gid"));
            if !cf_ids.iter().any(|(x, v)| *x == k && truthy(v)) { continue; }
            let v = cf_value(&c);
            if !v.is_null() { f.insert(format!("customfield_{k}"), v); }
        }
        if let Some(o) = own {
            if o.get("name").map(truthy).unwrap_or(false) {
                let k = js_text(o.get("name"));
                let rec = json!({ "name": o["name"], "email": or(o.get("email"), &json!("")), "id": js_text_or_empty(o.get("gid")) });
                match people.iter_mut().find(|(x, _)| *x == k) { Some(e) => e.1 = rec, None => people.push((k, rec)) }
            }
        }
        issues.push(json!({ "key": js_text(t.get("gid")), "url": or(t.get("permalink_url"), &json!("")), "fields": f }));
    }
    // the fields the mapping page can offer: Asana's own, plus this project's custom fields
    let mut fields = vec![
        json!({ "id": "summary", "name": "Name", "type": "string" }),
        json!({ "id": "status", "name": if stf.is_some() && use_field { "Status (field)" } else { "Section" }, "type": "status" }),
        json!({ "id": "assignee", "name": "Assignee", "type": "user" }), json!({ "id": "duedate", "name": "Due date", "type": "date" }),
        json!({ "id": "description", "name": "Description", "type": "string" }), json!({ "id": "updated", "name": "Last modified", "type": "date" }),
        json!({ "id": "resolutiondate", "name": "Completed on", "type": "date" }), json!({ "id": "labels", "name": "Tags", "type": "array", "items": "string" }),
        json!({ "id": "issuetype", "name": "Task type", "type": "issuetype" }),
    ];
    if any_start > 0 { fields.push(json!({ "id": "start_on", "name": "Start date", "type": "date", "native": true })); }
    if any_time > 0 { fields.push(json!({ "id": "timetracking", "name": "Time tracking", "type": "timetracking" })); }
    if any_dep > 0 { fields.push(json!({ "id": "issuelinks", "name": "Dependencies", "type": "issuelinks" })); }
    if any_pri > 0 { fields.push(json!({ "id": "priority", "name": "Priority", "type": "priority" })); }
    if any_par > 0 { fields.push(json!({ "id": "parent", "name": "Parent task", "type": "parent" })); }
    for (_, c) in &cf_ids {
        let mut m = Map::new();
        m.insert("id".into(), json!(format!("customfield_{}", js_text(c.get("gid")))));
        if let Some(n) = c.get("name") { m.insert("name".into(), n.clone()); }
        m.insert("type".into(), json!(field_type(c.get("resource_subtype"))));
        m.insert("items".into(), json!(if c.get("resource_subtype").and_then(|x| x.as_str()) == Some("multi_enum") { "option" } else { "" }));
        m.insert("custom".into(), json!(true));
        fields.push(Value::Object(m));
    }
    let people: Vec<Value> = js_key_order(people).into_iter().map(|(_, v)| v).collect();
    Ok(json!({ "project": { "gid": pid, "name": or(proj.get("name"), &json!("")) }, "statusSource": if use_field { "field" } else { "section" }, "statuses": statuses, "fields": fields, "people": people, "issues": issues, "more": more, "nativeStart": any_start > 0 }))
}
