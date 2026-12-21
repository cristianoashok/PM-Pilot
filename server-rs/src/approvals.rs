//! One-time approval tokens, the same as server/lib/approvals.js.
//! When the PM presses approve, publish or push, the app asks for a token naming the session, the kind of action and a
//! hash of the exact payload. Every Jira, Confluence and email write needs a matching, unused token: never another
//! session's, another action's, a changed payload's, and never twice. One token may cover a listed batch (a sprint push).

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64URL;
use base64::Engine;
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::auth::User;
use crate::http::Fail;

/// canon(v): JSON with object keys sorted, so the same content always hashes the same
pub fn canon(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(canon).collect::<Vec<_>>().join(",")),
        Value::Object(m) => {
            let mut keys: Vec<&String> = m.keys().collect();
            keys.sort_by(|a, b| crate::js::str_cmp(a, b));
            format!("{{{}}}", keys.iter().map(|k| format!("{}:{}", Value::String((*k).clone()), canon(&m[*k]))).collect::<Vec<_>>().join(","))
        }
        other => crate::js::js_json(other),
    }
}

pub fn hash_of(tool: &str, input: &Value) -> String {
    let input = if matches!(input, Value::Null) || !crate::js::truthy(input) { json!({}) } else { input.clone() };
    Sha256::digest(format!("{tool}\n{}", canon(&input)).as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// Which tools change something. Everything not on this list is a read.
pub fn is_write(tool: &str) -> bool {
    let t = tool.to_ascii_lowercase();
    ["create", "edit", "transition", "add", "update", "delete", "send", "reply", "forward", "label", "trash", "apply", "remove"].iter().any(|p| t.starts_with(p))
        || matches!(tool, "create_draft" | "update_draft" | "send_message")
}

struct Token { sid: String, left: Vec<(String, u32)>, exp: Instant }

pub struct Approvals { t: Mutex<HashMap<String, Token>>, ttl: Duration, max: usize }

fn sid(u: &User) -> String { format!("{}:{}", u.sub, u.exp) }

impl Approvals {
    pub fn new() -> Approvals { Approvals { t: Mutex::new(HashMap::new()), ttl: Duration::from_secs(600), max: 300 } }

    fn sweep(t: &mut HashMap<String, Token>) { let now = Instant::now(); t.retain(|_, v| v.exp >= now); }

    /// items: [{ tool, hash }]
    pub fn issue(&self, user: &User, items: &[Value]) -> Result<Value, Fail> {
        let mut t = self.t.lock().unwrap();
        Self::sweep(&mut t);
        if items.is_empty() { return Err(Fail::new(400, "Nothing to approve")); }
        if items.len() > self.max { return Err(Fail::new(400, &format!("Too many items in one approval (the limit is {})", self.max))); }
        let mut left: Vec<(String, u32)> = vec![];
        for i in items {
            let tool = i.get("tool").filter(|v| crate::js::truthy(v)).map(|v| crate::auth::js_text(Some(v))).unwrap_or_default();
            let hash = i.get("hash").filter(|v| crate::js::truthy(v)).map(|v| crate::auth::js_text(Some(v))).unwrap_or_default();
            let tool_ok = (3..=60).contains(&tool.chars().count()) && tool.chars().all(|c| c.is_ascii_alphabetic() || c == '_');
            let hash_ok = hash.len() == 64 && hash.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c));
            if !i.is_object() || !tool_ok || !hash_ok { return Err(Fail::new(400, "Bad approval item")); }
            let k = format!("{tool}:{hash}");
            match left.iter_mut().find(|(x, _)| *x == k) { Some(e) => e.1 += 1, None => left.push((k, 1)) }
        }
        if !left.iter().all(|(k, _)| is_write(k.split(':').next().unwrap_or(""))) { return Err(Fail::new(400, "Only changes need an approval")); }
        let mut b = [0u8; 24];
        rand::thread_rng().fill_bytes(&mut b);
        let token = B64URL.encode(b);
        t.insert(token.clone(), Token { sid: sid(user), left, exp: Instant::now() + self.ttl });
        Ok(json!({ "token": token, "expiresIn": self.ttl.as_secs(), "items": items.len() }))
    }

    /// true once; false for a missing, expired, foreign, wrong-action or already-used token
    pub fn consume(&self, user: &User, token: &str, tool: &str, hash: &str) -> bool {
        let mut t = self.t.lock().unwrap();
        Self::sweep(&mut t);
        let Some(tk) = t.get_mut(token) else { return false };
        if tk.sid != sid(user) { return false; }
        let k = format!("{tool}:{hash}");
        let Some(pos) = tk.left.iter().position(|(x, _)| *x == k) else { return false };
        if tk.left[pos].1 == 1 { tk.left.remove(pos); } else { tk.left[pos].1 -= 1; }
        if tk.left.is_empty() { t.remove(token); }
        true
    }
}

impl Default for Approvals { fn default() -> Self { Self::new() } }
