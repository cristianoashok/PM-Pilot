//! Company sign-in through an OpenID Connect provider (Entra ID, Okta, Google Workspace, Keycloak ...), the same as the
//! Oidc class in server/lib/auth.js: authorization code with PKCE, a nonce, and the sign-in state kept in a short-lived
//! signed cookie, so nothing waits in server memory. Roles come from one claim of the ID token.

use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64URL;
use base64::Engine;
use jsonwebtoken::{jwk::JwkSet, Algorithm, DecodingKey, Validation};
use rand::RngCore;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;

use crate::auth::{js_text, js_text_or_empty, Auth, User};
use crate::config::Config;
use crate::http::Fail;
use crate::js::truthy;

/// An error with no status: the Node server answers it as "Something went wrong on the server" (500).
fn plain(msg: &str) -> Fail { Fail::new(0, msg) }

pub struct Oidc {
    meta: Mutex<Option<Value>>,
    keys: Mutex<Option<(JwkSet, Instant)>>,
}

fn rand_b64(n: usize) -> String { let mut b = vec![0u8; n]; rand::thread_rng().fill_bytes(&mut b); B64URL.encode(b) }

/// application/x-www-form-urlencoded, as URLSearchParams writes it
pub fn form_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b { b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'*' | b'-' | b'.' | b'_' => out.push(b as char), b' ' => out.push('+'), _ => out.push_str(&format!("%{b:02X}")) }
    }
    out
}
fn form_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'+' { out.push(b' '); i += 1; continue; }
        if b[i] == b'%' && i + 2 < b.len() { if let Ok(x) = u8::from_str_radix(&s[i + 1..i + 3], 16) { out.push(x); i += 3; continue; } }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// new URL(endpoint) with searchParams.set for each pair, then toString()
fn with_params(endpoint: &str, q: &[(&str, String)]) -> Result<String, Fail> {
    let (rest, frag) = match endpoint.split_once('#') { Some((a, b)) => (a, Some(b)), None => (endpoint, None) };
    let (base, query) = match rest.split_once('?') { Some((a, b)) => (a.to_string(), b), None => (rest.to_string(), "") };
    let Some(sep) = base.find("://") else { return Err(plain("Invalid URL")) };
    let base = if base[sep + 3..].contains('/') { base } else { format!("{base}/") };
    let mut pairs: Vec<(String, String)> = query.split('&').filter(|x| !x.is_empty()).map(|x| { let (k, v) = x.split_once('=').unwrap_or((x, "")); (form_decode(k), form_decode(v)) }).collect();
    for (k, v) in q {
        match pairs.iter().position(|(x, _)| x == k) {
            Some(i) => { pairs[i].1 = v.clone(); let mut n = 0; pairs.retain(|(x, _)| { if x == k { n += 1; n == 1 } else { true } }); }
            None => pairs.push((k.to_string(), v.clone())),
        }
    }
    let qs = pairs.iter().map(|(k, v)| format!("{}={}", form_encode(k), form_encode(v))).collect::<Vec<_>>().join("&");
    Ok(format!("{base}{}{qs}{}", if qs.is_empty() { "" } else { "?" }, frag.map(|f| format!("#{f}")).unwrap_or_default()))
}

impl Oidc {
    pub fn new() -> Oidc { Oidc { meta: Mutex::new(None), keys: Mutex::new(None) } }

    async fn discover(&self, cfg: &Config, http: &reqwest::Client) -> Result<Value, Fail> {
        let mut m = self.meta.lock().await;
        if let Some(v) = m.as_ref() { return Ok(v.clone()); }
        let iss = cfg.oidc.issuer.strip_suffix('/').unwrap_or(&cfg.oidc.issuer);
        let r = http.get(format!("{iss}/.well-known/openid-configuration")).send().await.map_err(|_| plain("fetch failed"))?;
        if !r.status().is_success() { return Err(plain(&format!("OIDC discovery failed: {}", r.status().as_u16()))); }
        let v: Value = r.json().await.map_err(|_| plain("OIDC discovery returned no JSON"))?;
        *m = Some(v.clone());
        Ok(v)
    }

    /// The provider's signing keys: kept for 10 minutes, fetched again (at most every 30 seconds) for an unknown key id.
    async fn keys(&self, http: &reqwest::Client, uri: &str, refresh: bool) -> Option<JwkSet> {
        let mut k = self.keys.lock().await;
        let fresh = match k.as_ref() { Some((_, at)) => if refresh { at.elapsed() < Duration::from_secs(30) } else { at.elapsed() < Duration::from_secs(600) }, None => false };
        if fresh { return k.as_ref().map(|(s, _)| s.clone()); }
        if refresh && k.is_none() { return None; }
        let set: JwkSet = http.get(uri).send().await.ok()?.json().await.ok()?;
        *k = Some((set.clone(), Instant::now()));
        Some(set)
    }

    /// returns (url, pending): the caller sets the pending value as the signed pmp_oidc cookie
    pub async fn login_url(&self, cfg: &Config, http: &reqwest::Client, auth: &Auth, silent: bool) -> Result<(String, String), Fail> {
        let m = self.discover(cfg, http).await?;
        let (state, nonce, verifier) = (rand_b64(16), rand_b64(16), rand_b64(32));
        let challenge = B64URL.encode(Sha256::digest(verifier.as_bytes()));
        let ep = m.get("authorization_endpoint").and_then(|v| v.as_str()).ok_or_else(|| plain("Invalid URL"))?;
        let mut q = vec![("response_type", "code".to_string()), ("client_id", cfg.oidc.client_id.clone()), ("redirect_uri", format!("{}/auth/callback", cfg.base_url)), ("scope", cfg.oidc.scope.clone()),
            ("state", state.clone()), ("nonce", nonce.clone()), ("code_challenge", challenge), ("code_challenge_method", "S256".to_string())];
        if silent { q.push(("prompt", "none".to_string())); }
        let url = with_params(ep, &q)?;
        let mut p = Map::new();
        p.insert("state".into(), json!(state));
        p.insert("nonce".into(), json!(nonce));
        p.insert("verifier".into(), json!(verifier));
        p.insert("silent".into(), json!(silent));
        Ok((url, auth.signed(p, 10.0)))
    }

    fn role_from(cfg: &Config, claims: &Map<String, Value>) -> String {
        let c = &cfg.oidc;
        let vals: Vec<String> = match claims.get(&c.role_claim) {
            Some(Value::Array(a)) => a.iter().map(|x| js_text(Some(x)).to_lowercase()).collect(),
            Some(x) if truthy(x) => vec![js_text(Some(x)).to_lowercase()],
            _ => vec![],
        };
        let has = |l: &[String]| l.iter().any(|x| vals.contains(&x.to_lowercase()));
        if has(&c.admin_values) { "admin" } else if has(&c.pm_values) { "pm" } else if has(&c.management_values) { "management" } else { "none" }.to_string()
    }

    /// Finishes a sign-in. Err with status 400/401/403 on anything wrong; status 0 is an unexpected failure.
    pub async fn callback(&self, cfg: &Config, http: &reqwest::Client, auth: &Auth, code: &str, state: Option<&str>, pending: &str) -> Result<(User, Value), Fail> {
        let p = auth.unsigned(pending);
        let ok = p.as_ref().and_then(|p| p.get("state")).filter(|s| truthy(s)).map(|s| Some(s.as_str().unwrap_or("\u{0}")) == state).unwrap_or(false);
        let Some(p) = p.filter(|_| ok) else { return Err(Fail::new(400, "Sign-in expired or did not start here. Try again.")) };
        let m = self.discover(cfg, http).await?;
        let mut form = vec![("grant_type", "authorization_code".to_string()), ("code", code.to_string()), ("redirect_uri", format!("{}/auth/callback", cfg.base_url)),
            ("client_id", cfg.oidc.client_id.clone()), ("code_verifier", js_text(p.get("verifier")))];
        if !cfg.oidc.client_secret.is_empty() { form.push(("client_secret", cfg.oidc.client_secret.clone())); }
        let body = form.iter().map(|(k, v)| format!("{}={}", form_encode(k), form_encode(v))).collect::<Vec<_>>().join("&");
        let te = m.get("token_endpoint").and_then(|v| v.as_str()).ok_or_else(|| plain("fetch failed"))?;
        let r = http.post(te).header("content-type", "application/x-www-form-urlencoded").body(body).send().await.map_err(|_| plain("fetch failed"))?;
        let ok_status = r.status().is_success();
        let t: Value = r.json().await.map_err(|_| plain("The identity provider's answer was not JSON"))?;
        let id_token = t.get("id_token").filter(|v| truthy(v));
        if !ok_status || id_token.is_none() { return Err(Fail::new(401, "The identity provider refused the sign-in")); }
        let claims = self.verify(cfg, http, &m, &js_text(id_token)).await.ok_or_else(|| Fail::new(401, "The sign-in token could not be verified"))?;
        let nonce_ok = claims.get("nonce").filter(|v| truthy(v)).map(|n| Some(n) == p.get("nonce")).unwrap_or(false);
        if !nonce_ok { return Err(Fail::new(401, "The sign-in token does not belong to this sign-in (nonce)")); }
        let email = js_text_or_empty(claims.get("email")).trim().to_string();
        if email.is_empty() { return Err(Fail::new(401, "The identity provider did not return an email address")); }
        let ev = claims.get("email_verified");
        if cfg.oidc.require_email_verified && ev != Some(&json!(true)) && ev != Some(&json!("true")) {
            return Err(Fail::coded(403, "Your email address is not verified at the identity provider", "email_unverified"));
        }
        let name = claims.get("name").filter(|v| truthy(v)).cloned().unwrap_or_else(|| json!(email));
        let user = User { sub: email.to_lowercase(), name: name.as_str().map(|s| s.to_string()).unwrap_or_else(|| js_text(Some(&name))), role: Self::role_from(cfg, &claims), exp: String::new() };
        Ok((user, name))
    }

    /// Checks the ID token's signature with the provider's published keys, and its issuer, audience and times.
    async fn verify(&self, cfg: &Config, http: &reqwest::Client, m: &Value, tok: &str) -> Option<Map<String, Value>> {
        let header = jsonwebtoken::decode_header(tok).ok()?;
        if matches!(header.alg, Algorithm::HS256 | Algorithm::HS384 | Algorithm::HS512) { return None; }
        let uri = m.get("jwks_uri").and_then(|v| v.as_str())?;
        let mut v = Validation::new(header.alg);
        v.leeway = 0;
        v.validate_nbf = true;
        v.required_spec_claims = Default::default();
        v.set_audience(&[cfg.oidc.client_id.as_str()]);
        if let Some(iss) = m.get("issuer").and_then(|x| x.as_str()) { v.set_issuer(&[iss]); }
        for refresh in [false, true] {
            let set = self.keys(http, uri, refresh).await?;
            let found: Vec<_> = set.keys.iter().filter(|k| header.kid.is_none() || k.common.key_id == header.kid).collect();
            for k in &found {
                let Ok(key) = DecodingKey::from_jwk(k) else { continue };
                if let Ok(d) = jsonwebtoken::decode::<Map<String, Value>>(tok, &key, &v) { return Some(d.claims); }
            }
            if !found.is_empty() { return None; }
        }
        None
    }
}

impl Default for Oidc { fn default() -> Self { Self::new() } }
