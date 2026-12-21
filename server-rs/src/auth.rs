//! Sign-in and roles, the same as server/lib/auth.js (local accounts; company sign-in comes in stage 7).
//! users.json and secret.key in the data folder are shared with the Node server: the same scrypt password hashes
//! and the same signed session cookie, so a person signed in by one server is signed in on the other.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64URL;
use base64::Engine;
use hmac::{Hmac, Mac};
use rand::RngCore;
use serde_json::{json, Map, Value};
use sha2::Sha256;
use subtle::ConstantTimeEq;

use crate::config::Config;
use crate::http::Fail;

pub const ROLES: [&str; 4] = ["admin", "pm", "management", "none"];

/// The signed-in person.
#[derive(Clone, Debug)]
pub struct User {
    pub sub: String,
    pub name: String,
    pub role: String,
    /// the session's end time as the cookie holds it (an approval belongs to one session)
    pub exp: String,
}

pub struct Auth {
    cfg: Config,
    file: PathBuf,
    pub secret: Vec<u8>,
    /// the accounts, in the order they are in users.json
    pub users: Mutex<Map<String, Value>>,
    tries: Mutex<HashMap<String, (u32, Instant)>>,
}

/// scrypt with Node's defaults (N=16384, r=8, p=1), 64 bytes, base64url: the hashes Node wrote keep working.
pub fn hash(pw: &str, salt: &str) -> String {
    let params = scrypt::Params::new(14, 8, 1, 64).expect("scrypt params");
    let mut out = [0u8; 64];
    scrypt::scrypt(pw.as_bytes(), salt.as_bytes(), &params, &mut out).expect("scrypt");
    B64URL.encode(out)
}

/// One cookie's value from the Cookie header ('' when it is not there)
pub fn cookie_value(header: &str, name: &str) -> String {
    let pre = format!("{name}=");
    header.split(';').map(|s| s.trim_start()).find(|x| x.starts_with(&pre)).map(|c| c[pre.len()..].to_string()).unwrap_or_default()
}

/// JavaScript's String(value), for the few places the Node code turns any request value into text.
pub fn js_text(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => if n.is_f64() { crate::js::js_num(n.as_f64().unwrap_or(f64::NAN)) } else { n.to_string() },
        Some(Value::Array(a)) => a.iter().map(|x| match x { Value::Null => String::new(), _ => js_text(Some(x)) }).collect::<Vec<_>>().join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// JavaScript's `String(value || '')`
pub fn js_text_or_empty(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::Bool(false)) => String::new(),
        Some(Value::String(s)) if s.is_empty() => String::new(),
        Some(Value::Number(n)) if n.as_f64() == Some(0.0) => String::new(),
        other => js_text(other),
    }
}

fn rand_b64(n: usize) -> String { let mut b = vec![0u8; n]; rand::thread_rng().fill_bytes(&mut b); B64URL.encode(b) }

fn now_ms() -> i64 { chrono::Utc::now().timestamp_millis() }

fn valid_login_name(email: &str) -> bool {
    let is_email = { let p: Vec<&str> = email.split('@').collect(); p.len() == 2 && !p[0].is_empty() && !p[1].is_empty() && !email.chars().any(char::is_whitespace) };
    let is_user = email.chars().count() >= 3 && email.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '_' || c == '-');
    is_email || is_user
}

impl Auth {
    pub fn open(cfg: &Config) -> Auth {
        let _ = fs::create_dir_all(&cfg.data_dir);
        let file = cfg.data_dir.join("users.json");
        let users: Map<String, Value> = fs::read_to_string(&file).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        let secret_file = cfg.data_dir.join("secret.key");
        let secret = if !cfg.session_secret.is_empty() { cfg.session_secret.as_bytes().to_vec() }
            else if let Ok(b) = fs::read(&secret_file) { b }
            else { let mut b = vec![0u8; 32]; rand::thread_rng().fill_bytes(&mut b); let _ = fs::write(&secret_file, &b); crate::audit::restrict(&secret_file); b };
        let a = Auth { cfg: cfg.clone(), file, secret, users: Mutex::new(users), tries: Mutex::new(HashMap::new()) };
        // older installs had only pm / management: the first PM becomes the Admin
        if cfg.mode == "local" {
            let mut us = a.users.lock().unwrap();
            if !us.is_empty() && !us.values().any(|u| u["role"] == "admin") {
                let first = us.iter().filter(|(_, u)| u["role"] == "pm").min_by(|x, y| x.1["created"].as_str().unwrap_or("").cmp(y.1["created"].as_str().unwrap_or(""))).map(|(k, _)| k.clone());
                if let Some(k) = first { us[&k]["role"] = json!("admin"); drop(us); a.save(); }
            }
        }
        a
    }

    pub fn save(&self) {
        let us = self.users.lock().unwrap();
        // the same layout JSON.stringify(users, null, 1) writes
        let text = pretty1(&Value::Object(us.clone()));
        let _ = fs::write(&self.file, text);
        crate::audit::restrict(&self.file);
    }

    pub fn needs_setup(&self) -> bool { self.cfg.mode == "local" && self.users.lock().unwrap().is_empty() }

    /// The one ready-made account on a fresh install (see server/lib/seed.js); only the salt and hash are kept.
    pub fn seed_demo(&self) -> bool {
        if self.cfg.mode != "local" || !self.cfg.seed_demo || !self.users.lock().unwrap().is_empty() { return false; }
        self.users.lock().unwrap().insert("testdemo".into(), json!({ "name": "Test and demo", "role": "admin", "salt": "5awhHITWwCGXY3A9rHRPcw",
            "hash": "JydJuQRJ4WnfGltwe2tEhvYoT7w45Rgy4Vg3E4HUa-fJ0IPAzg6MBUE_pjrn9Sfn7e5Iy_ILi2JFmJfj9U4u2Q", "created": crate::audit::now_iso(), "seeded": true }));
        self.save();
        true
    }

    // ---- sessions: a signed token in a cookie ----
    pub fn sign(&self, payload: Map<String, Value>, hours: Option<f64>) -> String {
        let mut p = payload;
        let h = hours.unwrap_or_else(|| self.cfg.session_hours_now());
        p.insert("exp".into(), json!(now_ms() + (h * 3_600_000.0).round() as i64));
        let body = B64URL.encode(Value::Object(p).to_string());
        let mut m = Hmac::<Sha256>::new_from_slice(&self.secret).expect("hmac");
        m.update(body.as_bytes());
        format!("{body}.{}", B64URL.encode(m.finalize().into_bytes()))
    }

    /// a short-lived signed value (the sign-in state, so nothing waits in server memory)
    pub fn signed(&self, payload: Map<String, Value>, minutes: f64) -> String {
        let mut p = payload;
        p.insert("__s".into(), json!(1));
        self.sign(p, Some(minutes / 60.0))
    }
    pub fn unsigned(&self, tok: &str) -> Option<Map<String, Value>> {
        self.verify_raw(tok).filter(|p| p.get("__s").map(crate::js::truthy).unwrap_or(false))
    }

    pub fn sign_user(&self, u: &User) -> String {
        let mut p = Map::new();
        p.insert("sub".into(), json!(u.sub));
        p.insert("name".into(), json!(u.name));
        p.insert("role".into(), json!(u.role));
        self.sign(p, None)
    }

    fn verify_raw(&self, tok: &str) -> Option<Map<String, Value>> {
        let mut parts = tok.split('.');
        let (body, sig) = (parts.next()?, parts.next()?);
        if body.is_empty() || sig.is_empty() { return None; }
        let mut m = Hmac::<Sha256>::new_from_slice(&self.secret).ok()?;
        m.update(body.as_bytes());
        let want = m.finalize().into_bytes();
        let got = B64URL.decode(sig.trim_end_matches('=')).ok()?;
        if got.len() != want.len() || !bool::from(got.as_slice().ct_eq(want.as_slice())) { return None; }
        let p: Map<String, Value> = serde_json::from_slice(&B64URL.decode(body.trim_end_matches('=')).ok()?).ok()?;
        let exp = p.get("exp").and_then(|e| e.as_f64())?;
        if exp == 0.0 || exp < now_ms() as f64 { return None; }
        Some(p)
    }

    pub fn verify(&self, tok: &str) -> Option<User> {
        let p = self.verify_raw(tok)?;
        if p.get("__s").map(|v| !matches!(v, Value::Null | Value::Bool(false))).unwrap_or(false) { return None; }
        let sub = p.get("sub").map(|v| js_text(Some(v))).unwrap_or_default();
        let exp = p.get("exp").map(|v| match v { Value::Number(n) if !(n.is_i64() || n.is_u64()) => crate::js::js_num(n.as_f64().unwrap_or(0.0)), other => js_text(Some(other)) }).unwrap_or_default();
        let mut user = User { sub: sub.clone(), name: p.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string(), role: p.get("role").and_then(|v| v.as_str()).unwrap_or("").to_string(), exp };
        if self.cfg.mode == "local" {
            let us = self.users.lock().unwrap();
            let u = us.get(&sub)?;
            if u.get("disabled").map(|d| !matches!(d, Value::Null | Value::Bool(false))).unwrap_or(false) { return None; }
            user.role = u["role"].as_str().unwrap_or("").to_string();
            user.name = u["name"].as_str().unwrap_or("").to_string();
        }
        Some(user)
    }

    pub fn cookie(&self, tok: &str, clear: bool, name: Option<&str>, seconds: Option<i64>) -> String {
        let name = name.unwrap_or("pmp_session");
        let age = if clear { 0 } else { seconds.unwrap_or_else(|| (self.cfg.session_hours_now() * 3600.0).round() as i64) };
        format!("{name}={}; Path=/; HttpOnly; SameSite=Lax;{} Max-Age={age}", if clear { "" } else { tok }, if self.cfg.secure { " Secure;" } else { "" })
    }

    pub fn user_from_cookie_header(&self, header: &str) -> Option<User> {
        let v = cookie_value(header, "pmp_session");
        if v.is_empty() { None } else { self.verify(&v) }
    }

    // ---- roles ----
    pub fn can_read(u: &User) -> bool { matches!(u.role.as_str(), "admin" | "pm" | "management") }
    pub fn can_write(u: &User) -> bool { matches!(u.role.as_str(), "admin" | "pm") }
    pub fn is_admin(u: &User) -> bool { u.role == "admin" }

    // ---- local accounts ----
    fn throttle(&self, key: &str) -> Result<(), Fail> {
        let mut t = self.tries.lock().unwrap();
        let e = t.entry(key.to_string()).or_insert((0, Instant::now()));
        if e.1.elapsed() > Duration::from_secs(15 * 60) { *e = (0, Instant::now()); }
        if e.0 >= 8 { return Err(Fail::new(429, "Too many attempts. Wait 15 minutes.")); }
        e.0 += 1;
        Ok(())
    }

    fn admins_left(us: &Map<String, Value>) -> usize {
        us.values().filter(|x| x["role"] == "admin" && x.get("disabled").map(|d| matches!(d, Value::Null | Value::Bool(false))).unwrap_or(true)).count()
    }

    pub fn add_user(&self, email: Option<&Value>, name: Option<&Value>, password: Option<&Value>, role: &str) -> Result<String, Fail> {
        let email = js_text_or_empty(email).trim().to_lowercase();
        if !valid_login_name(&email) { return Err(Fail::new(400, "Enter an email or a username")); }
        if js_text_or_empty(password).encode_utf16().count() < 10 { return Err(Fail::new(400, "Use a password of at least 10 characters")); }
        if !ROLES.contains(&role) { return Err(Fail::new(400, "Role must be admin, pm, management or none")); }
        let mut us = self.users.lock().unwrap();
        if us.contains_key(&email) { return Err(Fail::new(409, "That user already exists")); }
        let salt = rand_b64(16);
        let name = match name { Some(v) if !js_text_or_empty(Some(v)).is_empty() => v.clone(), _ => json!(email) };
        us.insert(email.clone(), json!({ "name": name, "role": role, "salt": salt, "hash": hash(&js_text(password), &salt), "created": crate::audit::now_iso() }));
        drop(us);
        self.save();
        Ok(email)
    }

    pub fn login(&self, email: Option<&Value>, password: Option<&Value>) -> Result<User, Fail> {
        let email = js_text_or_empty(email).trim().to_lowercase();
        self.throttle(&email)?;
        let us = self.users.lock().unwrap();
        let u = us.get(&email).cloned();
        drop(us);
        let salt = u.as_ref().and_then(|u| u["salt"].as_str().map(|s| s.to_string())).unwrap_or_else(|| "x".repeat(22));
        let h = hash(&js_text(password), &salt);
        let ok = match &u {
            Some(u) if u.get("disabled").map(|d| matches!(d, Value::Null | Value::Bool(false))).unwrap_or(true) => {
                let stored = u["hash"].as_str().unwrap_or("");
                stored.len() == h.len() && bool::from(stored.as_bytes().ct_eq(h.as_bytes()))
            }
            _ => false,
        };
        if !ok { return Err(Fail::new(401, "Wrong email or password")); }
        self.tries.lock().unwrap().remove(&email);
        let u = u.unwrap();
        Ok(User { sub: email, name: u["name"].as_str().unwrap_or("").to_string(), role: u["role"].as_str().unwrap_or("").to_string(), exp: String::new() })
    }

    pub fn set_role(&self, email: &str, role: &str) -> Result<(), Fail> {
        let mut us = self.users.lock().unwrap();
        if !us.contains_key(email) { return Err(Fail::new(404, "No such user")); }
        if !ROLES.contains(&role) { return Err(Fail::new(400, "Bad role")); }
        if us[email]["role"] == "admin" && role != "admin" && Self::admins_left(&us) < 2 { return Err(Fail::new(400, "Keep at least one Admin")); }
        us[email]["role"] = json!(role);
        drop(us);
        self.save();
        Ok(())
    }

    pub fn set_password(&self, email: &str, pw: Option<&Value>) -> Result<(), Fail> {
        if js_text_or_empty(pw).encode_utf16().count() < 10 { return Err(Fail::new(400, "Use a password of at least 10 characters")); }
        let mut us = self.users.lock().unwrap();
        let Some(u) = us.get_mut(email) else { return Err(Fail::new(404, "No such user")) };
        let salt = rand_b64(16);
        u["hash"] = json!(hash(&js_text(pw), &salt));
        u["salt"] = json!(salt);
        drop(us);
        self.save();
        Ok(())
    }

    pub fn remove_user(&self, email: &str) -> Result<(), Fail> {
        let mut us = self.users.lock().unwrap();
        let Some(u) = us.get(email) else { return Ok(()) };
        if u["role"] == "admin" && Self::admins_left(&us) < 2 { return Err(Fail::new(400, "Keep at least one Admin")); }
        us.shift_remove(email);
        drop(us);
        self.save();
        Ok(())
    }

    pub fn list(&self) -> Value {
        let us = self.users.lock().unwrap();
        Value::Array(us.iter().map(|(email, u)| {
            let mut m = Map::new();
            m.insert("email".into(), json!(email));
            if let Some(v) = u.get("name") { m.insert("name".into(), v.clone()); }
            if let Some(v) = u.get("role") { m.insert("role".into(), v.clone()); }
            if let Some(v) = u.get("created") { m.insert("created".into(), v.clone()); }
            Value::Object(m)
        }).collect())
    }
}

/// JSON.stringify(value, null, 1): one space of indent per level.
pub fn pretty1(v: &Value) -> String {
    let mut buf = Vec::new();
    let fmt = serde_json::ser::PrettyFormatter::with_indent(b" ");
    let mut ser = serde_json::Serializer::with_formatter(&mut buf, fmt);
    serde::Serialize::serialize(v, &mut ser).expect("json");
    String::from_utf8(buf).unwrap_or_default()
}
