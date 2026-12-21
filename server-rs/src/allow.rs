//! What a Jira or Confluence write may touch, the same lists as server/lib/allow.js. Anything outside them is refused
//! before it is sent: only the fields PM Pilot manages, only this project's Jira items and Confluence space.

use serde_json::Value;

use crate::auth::js_text;
use crate::store::Store;

const EDIT_BASE: [&str; 6] = ["description", "duedate", "labels", "assignee", "customfield_10020", "customfield_10021"];
const CREATE_BASE: [&str; 4] = ["labels", "duedate", "assignee", "priority"];
const TOP_EDIT: [&str; 4] = ["cloudId", "issueIdOrKey", "fields", "contentFormat"];
const TOP_CREATE: [&str; 10] = ["cloudId", "projectKey", "issueTypeName", "summary", "description", "parent", "additional_fields", "assignee_account_id", "transition", "contentFormat"];
const TOP_COMMENT: [&str; 4] = ["cloudId", "issueIdOrKey", "commentBody", "contentFormat"];
const TOP_TRANSITION: [&str; 3] = ["cloudId", "issueIdOrKey", "transition"];
const TOP_CPAGE: [&str; 6] = ["cloudId", "spaceId", "parentId", "title", "body", "contentFormat"];
const TOP_UPAGE: [&str; 6] = ["cloudId", "pageId", "title", "body", "contentFormat", "versionMessage"];

struct ProjectCfg { field_ids: Vec<String>, jira_key: String, conf_space: String }

fn project_cfg(store: &Store, pid: &str) -> ProjectCfg {
    let g = |p: &str| -> Option<Value> { store.get(&format!("projects/{pid}/{p}")).ok().filter(|d| d["exists"] == Value::Bool(true)).map(|d| d["data"].clone()) };
    let mut ids: Vec<String> = vec![];
    let mut add = |s: String| if !ids.contains(&s) { ids.push(s) };
    let (jf, integ) = if pid.is_empty() { (None, None) } else { (g("project/jira_fields"), g("project/integrations")) };
    if let Some(jf) = &jf {
        if let Some(m) = jf.get("map").and_then(|m| m.as_object()) { for v in m.values() { if crate::js::truthy(v) { add(js_text(Some(v))); } } }
        if let Some(a) = jf.get("extra").and_then(|e| e.as_array()) { for x in a { if let Some(id) = x.get("id").filter(|v| crate::js::truthy(v)) { add(js_text(Some(id))); } } }
        if let Some(m) = jf.get("fill").and_then(|m| m.as_object()) { for k in m.keys() { add(k.clone()); } }
    }
    let pick = |o: &Option<Value>, a: &str, b: &str| o.as_ref().and_then(|i| i.get(a)).and_then(|j| j.get(b)).filter(|v| crate::js::truthy(v)).map(|v| js_text(Some(v))).unwrap_or_default();
    ProjectCfg { field_ids: ids, jira_key: pick(&integ, "jira", "projectKey"), conf_space: pick(&integ, "confluence", "spaceId") }
}

/// keys of an object that are not in the allowed list, in the object's key order
fn extra(obj: Option<&Value>, ok: &[&str], more: &[String]) -> Vec<String> {
    let keys: Vec<String> = match obj { Some(Value::Object(m)) => crate::js::js_key_order(m.iter().map(|(k, _)| (k.clone(), ())).collect()).into_iter().map(|(k, _)| k).collect(), _ => vec![] };
    keys.into_iter().filter(|k| !ok.contains(&k.as_str()) && !more.contains(k)).collect()
}

fn own_issue(key: Option<&Value>, jira_key: &str) -> bool {
    jira_key.is_empty() || crate::auth::js_text_or_empty(key).to_uppercase().starts_with(&format!("{}-", jira_key.to_uppercase()))
}

/// '' when fine, else a plain sentence saying what is not allowed
pub fn check(tool: &str, input: &Value, store: &Store, pid: &str) -> String {
    let c = project_cfg(store, pid);
    let none: Vec<String> = vec![];
    let i = |k: &str| input.get(k);
    let not_own = || format!("{} is not an item of this project ({}).", js_text(i("issueIdOrKey")), c.jira_key);
    match tool {
        "editJiraIssue" => {
            let x = extra(Some(input), &TOP_EDIT, &none); if !x.is_empty() { return format!("PM Pilot does not send {} to Jira.", x.join(", ")); }
            if !own_issue(i("issueIdOrKey"), &c.jira_key) { return not_own(); }
            let x = extra(i("fields"), &EDIT_BASE, &c.field_ids); if !x.is_empty() { return format!("The field {} is not one PM Pilot manages, so it was not changed.", x.join(", ")); }
            let empty = match i("fields") { Some(v) if crate::js::truthy(v) => match v { Value::Object(m) => m.is_empty(), Value::Array(a) => a.is_empty(), Value::String(s) => s.is_empty(), _ => true }, _ => true };
            if empty { return "There is nothing to change.".into(); }
            String::new()
        }
        "createJiraIssue" => {
            let x = extra(Some(input), &TOP_CREATE, &none); if !x.is_empty() { return format!("PM Pilot does not send {} to Jira.", x.join(", ")); }
            if !c.jira_key.is_empty() && i("projectKey").map(crate::js::truthy).unwrap_or(false) && js_text(i("projectKey")).to_uppercase() != c.jira_key.to_uppercase() { return format!("New work can only be created in {} for this project.", c.jira_key); }
            let x = extra(i("additional_fields"), &CREATE_BASE, &c.field_ids); if !x.is_empty() { return format!("The field {} is not in Connection mapping or \"Fill when pushing new work\", so it was not sent.", x.join(", ")); }
            String::new()
        }
        "addCommentToJiraIssue" => { let x = extra(Some(input), &TOP_COMMENT, &none); if !x.is_empty() { return format!("PM Pilot does not send {} to Jira.", x.join(", ")); } if own_issue(i("issueIdOrKey"), &c.jira_key) { String::new() } else { not_own() } }
        "transitionJiraIssue" => { let x = extra(Some(input), &TOP_TRANSITION, &none); if !x.is_empty() { return format!("PM Pilot does not send {} to Jira.", x.join(", ")); } if own_issue(i("issueIdOrKey"), &c.jira_key) { String::new() } else { not_own() } }
        "createConfluencePage" => { let x = extra(Some(input), &TOP_CPAGE, &none); if !x.is_empty() { return format!("PM Pilot does not send {} to Confluence.", x.join(", ")); } if !c.conf_space.is_empty() && js_text(i("spaceId")) != c.conf_space { "Pages can only be created in this project's Confluence space.".into() } else { String::new() } }
        "updateConfluencePage" => { let x = extra(Some(input), &TOP_UPAGE, &none); if !x.is_empty() { format!("PM Pilot does not send {} to Confluence.", x.join(", ")) } else { String::new() } }
        _ => format!("This build does not make that change: {tool}"),
    }
}
