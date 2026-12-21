//! The audit log, the same file and format as server/lib/audit.js: audit.log in the data folder, one JSON line per event,
//! each line carrying a keyed hash (HMAC-SHA256) of the line before it, so a changed, removed or reordered line is found.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::Sha256;

pub struct Audit {
    file: PathBuf,
    secret: Vec<u8>,
    state: Mutex<(u64, String)>, // last line number, last hash
}

#[derive(Default)]
pub struct Event<'a> {
    pub user: &'a str,
    pub role: &'a str,
    pub action: &'a str,
    pub kind: &'a str,
    pub project: &'a str,
    pub target: &'a str,
    pub detail: &'a str,
    pub ok: bool,
    pub ip: &'a str,
}

/// Control characters become spaces, then the text is cut to n UTF-16 units, as JavaScript's slice does.
fn clip(s: &str, n: usize) -> String {
    let cleaned: String = s.chars().map(|c| if (c as u32) < 0x20 { ' ' } else { c }).collect();
    let units: Vec<u16> = cleaned.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&units)
}

/// JSON.stringify of a string, so hashes match the Node server's byte for byte.
pub fn js_string(s: &str) -> String { serde_json::to_string(s).unwrap_or_default() }

pub fn now_iso() -> String { chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string() }

impl Audit {
    pub fn open(dir: &std::path::Path, secret: &[u8]) -> Audit {
        let file = dir.join("audit.log");
        let _ = fs::create_dir_all(dir);
        if !file.exists() { let _ = fs::write(&file, ""); }
        restrict(&file);
        let mut key = b"audit:".to_vec();
        key.extend_from_slice(secret);
        let mut seq = 0u64;
        let mut prev = "0".repeat(64);
        if let Ok(text) = fs::read_to_string(&file) {
            if let Some(last) = text.split('\n').filter(|l| !l.is_empty()).last() {
                if let Ok(v) = serde_json::from_str::<Value>(last) {
                    seq = v.get("n").and_then(|n| n.as_u64()).unwrap_or(0);
                    if let Some(h) = v.get("h").and_then(|h| h.as_str()) { prev = h.to_string(); }
                }
            }
        }
        Audit { file, secret: key, state: Mutex::new((seq, prev)) }
    }

    fn hash(&self, prev: &str, body: &str) -> String {
        let mut m = Hmac::<Sha256>::new_from_slice(&self.secret).expect("hmac key");
        m.update(prev.as_bytes());
        m.update(body.as_bytes());
        m.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
    }

    pub fn append(&self, e: Event) -> Value {
        let mut st = self.state.lock().unwrap();
        let mut rec = Map::new();
        rec.insert("n".into(), json!(st.0 + 1));
        rec.insert("at".into(), json!(now_iso()));
        rec.insert("user".into(), json!(clip(e.user, 120)));
        rec.insert("role".into(), json!(clip(e.role, 20)));
        rec.insert("action".into(), json!(clip(e.action, 80)));
        rec.insert("kind".into(), json!(clip(e.kind, 20)));
        rec.insert("project".into(), json!(clip(e.project, 80)));
        rec.insert("target".into(), json!(clip(e.target, 240)));
        rec.insert("detail".into(), json!(clip(e.detail, 400)));
        rec.insert("ok".into(), json!(e.ok));
        rec.insert("ip".into(), json!(clip(e.ip, 60)));
        let body = Value::Object(rec.clone()).to_string();
        let h = self.hash(&st.1, &body);
        let mut line = rec.clone();
        line.insert("h".into(), json!(h));
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&self.file) {
            let _ = writeln!(f, "{}", Value::Object(line));
        }
        st.0 += 1;
        st.1 = h;
        Value::Object(rec)
    }

    /// newest first. Filters: project, user, action (prefix), kind, since / until (ISO), q (text), limit
    pub fn read(&self, f: &[(String, String)]) -> Vec<Value> {
        let get = |k: &str| f.iter().find(|(x, _)| x == k).map(|(_, v)| v.as_str()).unwrap_or("");
        let lim_in = { let t = get("limit").trim(); if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) } };
        let lim = (if lim_in.is_nan() || lim_in == 0.0 { 200.0 } else { lim_in }).min(5000.0);
        let q = get("q").to_lowercase();
        let text = fs::read_to_string(&self.file).unwrap_or_default();
        let mut out: Vec<Value> = vec![];
        let st = |r: &Map<String, Value>, k: &str| r.get(k).map(|v| crate::auth::js_text(Some(v))).unwrap_or_else(|| "undefined".into());
        for l in text.split('\n').filter(|l| !l.is_empty()).collect::<Vec<_>>().into_iter().rev() {
            if (out.len() as f64) >= lim { break; }
            let Ok(Value::Object(mut r)) = serde_json::from_str::<Value>(l) else { continue };
            let is = |k: &str, want: &str| r.get(k).and_then(|v| v.as_str()) == Some(want);
            if !get("project").is_empty() && !is("project", get("project")) { continue; }
            if !get("user").is_empty() && !is("user", &get("user").to_lowercase()) { continue; }
            if !get("action").is_empty() && !st(&r, "action").starts_with(get("action")) { continue; }
            if !get("kind").is_empty() && !is("kind", get("kind")) { continue; }
            if !get("since").is_empty() && crate::js::str_cmp(&st(&r, "at"), get("since")).is_lt() { continue; }
            if !get("until").is_empty() && crate::js::str_cmp(&st(&r, "at"), get("until")).is_gt() { continue; }
            if !q.is_empty() && !format!("{} {} {} {} {}", st(&r, "user"), st(&r, "action"), st(&r, "target"), st(&r, "detail"), st(&r, "project")).to_lowercase().contains(&q) { continue; }
            r.shift_remove("h");
            out.push(Value::Object(r));
        }
        out
    }

    /// true when every line is where and what it was written as
    pub fn verify(&self) -> Value {
        let text = fs::read_to_string(&self.file).unwrap_or_default();
        let (mut prev, mut n, mut bad) = ("0".repeat(64), 0u64, None::<usize>);
        for (i, l) in text.split('\n').filter(|l| !l.is_empty()).enumerate() {
            let Ok(Value::Object(mut r)) = serde_json::from_str::<Value>(l) else { bad = Some(i + 1); break };
            let h = r.shift_remove("h").and_then(|h| h.as_str().map(|s| s.to_string())).unwrap_or_default();
            let rn = r.get("n").and_then(|x| x.as_u64()).unwrap_or(0);
            if rn != n + 1 || self.hash(&prev, &Value::Object(r).to_string()) != h { bad = Some(i + 1); break; }
            prev = h;
            n = rn;
        }
        json!({ "ok": bad.is_none(), "entries": n, "firstBadLine": bad })
    }
}

#[cfg(unix)]
pub fn restrict(p: &std::path::Path) { use std::os::unix::fs::PermissionsExt; let _ = fs::set_permissions(p, fs::Permissions::from_mode(0o600)); }
#[cfg(not(unix))]
pub fn restrict(_p: &std::path::Path) {}

/// the rows as CSV; a cell that a spreadsheet would run as a formula starts with '
pub fn csv(rows: &[Value]) -> String {
    let esc = |v: Option<&Value>| {
        let mut v = match v { None | Some(Value::Null) => String::new(), other => crate::auth::js_text(other) };
        if v.starts_with(['=', '+', '-', '@', '\t', '\r']) { v = format!("'{v}"); }
        if v.contains(['"', ',', '\n']) { format!("\"{}\"", v.replace('"', "\"\"")) } else { v }
    };
    let cols = ["n", "at", "user", "role", "action", "kind", "project", "target", "detail", "ok", "ip"];
    let mut lines = vec![cols.join(",")];
    for r in rows { lines.push(cols.iter().map(|c| esc(r.get(*c))).collect::<Vec<_>>().join(",")); }
    lines.join("\r\n") + "\r\n"
}
