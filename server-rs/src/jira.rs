//! Jira and Confluence Cloud through their REST APIs, answering the same tool calls the app makes (server/lib/jira.js).
//! Nothing here writes unless the PM approved it in the app first: the route checks the approval, this carries it out.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Map, Value};

use crate::auth::{js_text, js_text_or_empty};
use crate::config::Config;
use crate::http::Fail;
use crate::js::{encode_uri_component as enc, or, truthy};

struct Client<'a> { base: String, auth: String, http: &'a reqwest::Client }

fn client<'a>(cfg: &Config, http: &'a reqwest::Client) -> Result<Client<'a>, Fail> {
    if cfg.jira_site.is_empty() || cfg.jira_email.is_empty() || cfg.jira_token.is_empty() {
        return Err(Fail::coded(503, "Jira is not connected: set JIRA_SITE, JIRA_EMAIL and JIRA_API_TOKEN on the server.", "server_not_connected"));
    }
    Ok(Client { base: cfg.jira_site.trim_end_matches('/').to_string(), auth: format!("Basic {}", STANDARD.encode(format!("{}:{}", cfg.jira_email, cfg.jira_token))), http })
}

impl Client<'_> {
    async fn call(&self, method: &str, p: &str, body: Option<Value>) -> Result<Value, Fail> {
        let m = reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET);
        let mut rq = self.http.request(m, format!("{}{p}", self.base)).header("authorization", &self.auth).header("accept", "application/json").header("content-type", "application/json");
        if let Some(b) = body { rq = rq.body(crate::js::js_json(&b)); }
        let r = rq.send().await.map_err(|_| Fail::coded(500, "fetch failed", "tool_error"))?;
        let status = r.status().as_u16();
        let t = r.text().await.unwrap_or_default();
        let j: Value = if t.is_empty() { json!({}) } else { serde_json::from_str(&t).unwrap_or_else(|_| json!({ "raw": t })) };
        if status == 401 || status == 403 { return Err(Fail::coded(502, &format!("Jira refused the sign-in ({status}). Check the email and API token."), "needs_reauth")); }
        if !(200..300).contains(&status) {
            let em = j.get("errorMessages").and_then(|e| e.as_array()).map(|a| a.iter().map(|x| js_text(Some(x))).collect::<Vec<_>>().join(" ")).unwrap_or_default();
            let msg = if !em.is_empty() { em } else if let Some(m) = j.get("message").filter(|m| truthy(m)) { js_text(Some(m)) } else { format!("Jira returned {status}") };
            return Err(Fail::coded(502, &msg, "tool_error"));
        }
        Ok(j)
    }
}

fn list_of(v: &Value, k: &str) -> Value { match v.get(k) { Some(x) if truthy(x) => x.clone(), _ => json!([]) } }
fn lines(v: Option<&Value>) -> String { match v { None | Some(Value::Null) => String::new(), other => js_text(other) } }

fn project_key(i: &Value) -> Result<String, Fail> {
    let key = js_text_or_empty(i.get("projectKey"));
    let ok = key.len() >= 2 && key.len() <= 20 && key.chars().next().map(|c| c.is_ascii_alphabetic()).unwrap_or(false) && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    if ok { Ok(key) } else { Err(Fail::coded(400, "A project key is needed", "tool_error")) }
}

async fn run(cfg: &Config, http: &reqwest::Client, tool: &str, i: &Value) -> Result<Value, Fail> {
    let c = || client(cfg, http);
    Ok(match tool {
        "getAccessibleAtlassianResources" => { let c = c()?; let name = c.base.strip_prefix("https://").or_else(|| c.base.strip_prefix("http://")).unwrap_or(&c.base).to_string(); json!([{ "id": "site", "url": c.base, "name": name, "scopes": [] }]) }
        "getVisibleJiraProjects" => { let r = c()?.call("GET", &format!("/rest/api/2/project/search?maxResults={}", js_text(Some(or(i.get("maxResults"), &json!(50))))), None).await?; json!({ "values": list_of(&r, "values") }) }
        "searchJiraIssuesUsingJql" => {
            let mut body = Map::new();
            if let Some(j) = i.get("jql") { body.insert("jql".into(), j.clone()); }
            body.insert("maxResults".into(), or(i.get("maxResults"), &json!(50)).clone());
            body.insert("fields".into(), or(i.get("fields"), &json!(["summary", "status"])).clone());
            if let Some(t) = i.get("nextPageToken").filter(|t| truthy(t)) { body.insert("nextPageToken".into(), t.clone()); }
            let body = Value::Object(body);
            let r = c()?.call("POST", "/rest/api/3/search/jql", Some(body)).await?;
            let npt = r.get("nextPageToken").filter(|t| truthy(t)).cloned();
            json!({ "issues": list_of(&r, "issues"), "isLast": r.get("isLast") != Some(&json!(false)) && npt.is_none(), "nextPageToken": npt.unwrap_or(Value::Null) })
        }
        "getJiraBoardSprints" => {
            let cl = c()?; let key = project_key(i)?;
            let boards = list_of(&cl.call("GET", &format!("/rest/agile/1.0/board?projectKeyOrId={}&maxResults=20", enc(&key)), None).await?, "values");
            let mut out: Vec<Value> = vec![]; let mut seen: Vec<Value> = vec![];
            for b in boards.as_array().cloned().unwrap_or_default().into_iter().take(5) {
                if b.get("type") == Some(&json!("kanban")) { continue; }
                let mut start: i64 = 0;
                for _ in 0..5 {
                    let r = cl.call("GET", &format!("/rest/agile/1.0/board/{}/sprint?state=active,future,closed&maxResults=50&startAt={start}", js_text(b.get("id"))), None).await?;
                    let vals = list_of(&r, "values").as_array().cloned().unwrap_or_default();
                    for s in &vals { let id = s.get("id").cloned().unwrap_or(Value::Null); if !seen.contains(&id) { seen.push(id.clone()); out.push(obj2(&[("id", s.get("id")), ("name", s.get("name")), ("state", s.get("state")), ("boardId", b.get("id"))])); } }
                    if r.get("isLast") != Some(&json!(false)) || vals.is_empty() { break; }
                    start += vals.len() as i64;
                }
            }
            json!({ "sprints": out })
        }
        "getJiraBoardConfig" => {
            let cl = c()?; let key = project_key(i)?;
            let boards = list_of(&cl.call("GET", &format!("/rest/agile/1.0/board?projectKeyOrId={}&maxResults=5", enc(&key)), None).await?, "values");
            for b in boards.as_array().cloned().unwrap_or_default() {
                if let Ok(conf) = cl.call("GET", &format!("/rest/agile/1.0/board/{}/configuration", js_text(b.get("id"))), None).await {
                    let f = conf.get("estimation").and_then(|e| e.get("field"));
                    let f = f.filter(|v| truthy(v));
                    if let Some(fid) = f.and_then(|f| f.get("fieldId")).filter(|v| truthy(v)) { return Ok(obj2(&[("boardId", b.get("id")), ("estimationField", Some(fid))])); }
                }
            }
            json!({ "estimationField": "" })
        }
        "getTransitionsForJiraIssue" => { let r = c()?.call("GET", &format!("/rest/api/2/issue/{}/transitions", enc(&js_text(i.get("issueIdOrKey")))), None).await?; json!({ "transitions": list_of(&r, "transitions") }) }
        "transitionJiraIssue" => { c()?.call("POST", &format!("/rest/api/2/issue/{}/transitions", enc(&js_text(i.get("issueIdOrKey")))), Some(transition_body(i))).await?; json!({ "ok": true }) }
        "addCommentToJiraIssue" => { let r = c()?.call("POST", &format!("/rest/api/2/issue/{}/comment", enc(&js_text(i.get("issueIdOrKey")))), Some(json!({ "body": lines(i.get("commentBody")) }))).await?; id_only(&r) }
        "editJiraIssue" => { c()?.call("PUT", &format!("/rest/api/2/issue/{}", enc(&js_text(i.get("issueIdOrKey")))), Some(json!({ "fields": or(i.get("fields"), &json!({})) }))).await?; json!({ "ok": true }) }
        "createJiraIssue" => {
            let cl = c()?;
            let mut f = Map::new();
            f.insert("project".into(), opt_obj("key", i.get("projectKey")));
            f.insert("issuetype".into(), opt_obj("name", i.get("issueTypeName")));
            if let Some(s) = i.get("summary") { f.insert("summary".into(), s.clone()); }
            if let Some(d) = i.get("description").filter(|d| truthy(d)) { f.insert("description".into(), json!(lines(Some(d)))); }
            if let Some(Value::Object(a)) = i.get("additional_fields").filter(|v| truthy(v)) { for (k, v) in a { f.insert(k.clone(), v.clone()); } }
            if let Some(p) = i.get("parent").filter(|v| truthy(v)) { f.insert("parent".into(), json!({ "key": p })); }
            let r = cl.call("POST", "/rest/api/2/issue", Some(json!({ "fields": f }))).await?;
            if i.get("transition").and_then(|t| t.get("id")).map(truthy).unwrap_or(false) {
                let _ = cl.call("POST", &format!("/rest/api/2/issue/{}/transitions", js_text(r.get("key"))), Some(transition_body(i))).await; // the issue exists; the app shows it as created
            }
            keep(&r, &["key", "id"])
        }
        "getConfluenceSpaces" => {
            let r = c()?.call("GET", &format!("/wiki/api/v2/spaces?limit={}&status={}", js_text(Some(or(i.get("limit"), &json!(100)))), js_text(Some(or(i.get("status"), &json!("current"))))), None).await?;
            json!({ "results": list_of(&r, "results") })
        }
        "createConfluencePage" => {
            let mut b = Map::new();
            if let Some(v) = i.get("spaceId") { b.insert("spaceId".into(), v.clone()); }
            b.insert("status".into(), json!("current"));
            if let Some(v) = i.get("title") { b.insert("title".into(), v.clone()); }
            if let Some(p) = i.get("parentId").filter(|v| truthy(v)) { b.insert("parentId".into(), p.clone()); }
            b.insert("body".into(), opt_body(i.get("body")));
            let r = c()?.call("POST", "/wiki/api/v2/pages", Some(Value::Object(b))).await?;
            keep(&r, &["id", "title", "_links"])
        }
        "updateConfluencePage" => {
            let cl = c()?; let pid = enc(&js_text(i.get("pageId")));
            let cur = cl.call("GET", &format!("/wiki/api/v2/pages/{pid}"), None).await?;
            let n = cur.get("version").filter(|v| truthy(v)).and_then(|v| v.get("number")).filter(|v| truthy(v)).and_then(|v| v.as_f64()).unwrap_or(1.0) + 1.0;
            let mut b = Map::new();
            if let Some(v) = i.get("pageId") { b.insert("id".into(), v.clone()); }
            b.insert("status".into(), json!("current"));
            let title = if i.get("title").map(truthy).unwrap_or(false) { i.get("title") } else { cur.get("title") };
            if let Some(t) = title { b.insert("title".into(), t.clone()); }
            b.insert("body".into(), opt_body(i.get("body")));
            b.insert("version".into(), json!({ "number": if n.fract() == 0.0 { json!(n as i64) } else { json!(n) }, "message": crate::js::or(i.get("versionMessage"), &json!("")) }));
            let r = cl.call("PUT", &format!("/wiki/api/v2/pages/{pid}"), Some(Value::Object(b))).await?;
            keep(&r, &["id", "title"])
        }
        _ => return Err(Fail::coded(404, &format!("This build does not support the tool \"{tool}\""), "not_in_manifest")),
    })
}

/// { transition: i.transition } with undefined left out
fn transition_body(i: &Value) -> Value { match i.get("transition") { Some(t) => json!({ "transition": t }), None => json!({}) } }
fn opt_obj(k: &str, v: Option<&Value>) -> Value { match v { Some(x) => json!({ k: x }), None => json!({}) } }
fn opt_body(v: Option<&Value>) -> Value { match v { Some(x) => json!({ "representation": "storage", "value": x }), None => json!({ "representation": "storage" }) } }
fn id_only(r: &Value) -> Value { keep(r, &["id"]) }
/// { a: r.a, b: r.b } with the ones r does not have left out (JSON.stringify drops undefined)
fn obj2(items: &[(&str, Option<&Value>)]) -> Value { let mut m = Map::new(); for (k, v) in items { if let Some(v) = v { m.insert(k.to_string(), (*v).clone()); } } Value::Object(m) }
fn keep(r: &Value, keys: &[&str]) -> Value { let mut m = Map::new(); for k in keys { if let Some(v) = r.get(*k) { m.insert(k.to_string(), v.clone()); } } Value::Object(m) }

pub async fn call_tool(cfg: &Config, http: &reqwest::Client, tool: &str, input: &Value) -> Result<Value, Fail> {
    let input = if truthy(input) { input.clone() } else { json!({}) };
    Ok(json!({ "payload": run(cfg, http, tool, &input).await? }))
}
