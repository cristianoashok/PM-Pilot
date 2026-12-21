//! AI calls go through the server, so the API key never reaches the browser. The same as server/lib/ai.js.

use std::collections::HashMap;

use serde_json::{json, Value};

use crate::config::Config;
use crate::http::Fail;

pub fn tiers(env: &HashMap<String, String>) -> [(String, String); 3] {
    let g = |k: &str, d: &str| env.get(k).filter(|s| !s.is_empty()).cloned().unwrap_or_else(|| d.to_string());
    [("quick".into(), g("PMP_MODEL_QUICK", "claude-haiku-5-5")), ("default".into(), g("PMP_MODEL_DEFAULT", "claude-sonnet-5-5")), ("complex".into(), g("PMP_MODEL_COMPLEX", "claude-opus-5-5"))]
}

pub async fn sample(cfg: &Config, client: &reqwest::Client, body: &Value) -> Result<Value, Fail> {
    if cfg.anthropic_key.is_empty() {
        return Err(Fail::coded(503, "AI is off: no ANTHROPIC_API_KEY is set on the server. Everything else works without it.", "ai_off"));
    }
    let input = body.get("input");
    let messages: Vec<Value> = match input {
        Some(Value::Array(a)) => a.iter().map(|m| json!({ "role": m.get("role").cloned().unwrap_or(Value::Null), "content": crate::auth::js_text(m.get("content")) })).collect(),
        other => vec![json!({ "role": "user", "content": crate::auth::js_text_or_empty(other) })],
    };
    if messages.is_empty() || messages.last().map(|m| m["role"] != "user").unwrap_or(true) { return Err(Fail::new(400, "The last message must be from the user")); }
    let tier = body.get("modelTier").and_then(|t| t.as_str()).unwrap_or("");
    let model = cfg.tiers.iter().find(|(k, _)| k == tier).or_else(|| cfg.tiers.iter().find(|(k, _)| k == "default")).map(|(_, m)| m.clone()).unwrap_or_default();
    let max_tokens = crate::js::or(body.get("maxTokens"), &json!(16000)).clone();
    let base = if cfg.anthropic_base.is_empty() { "https://api.anthropic.com".to_string() } else { cfg.anthropic_base.clone() };
    let r = client.post(format!("{base}/v1/messages"))
        .header("content-type", "application/json").header("x-api-key", &cfg.anthropic_key).header("anthropic-version", "2023-06-01")
        .body(json!({ "model": model, "max_tokens": max_tokens, "messages": messages }).to_string())
        .send().await.map_err(|_| Fail::new(500, "fetch failed"))?;
    let status = r.status().as_u16();
    let j: Value = r.json().await.unwrap_or_else(|_| json!({}));
    if !(200..300).contains(&status) {
        let msg = j.get("error").and_then(|e| e.get("message")).filter(|m| crate::js::truthy(m)).map(|m| crate::auth::js_text(Some(m))).unwrap_or_else(|| format!("The AI service returned {status}"));
        return Err(if status == 429 { Fail::coded(429, &msg, "rate_limited") } else { Fail::coded(502, &msg, "upstream_error") });
    }
    let text: String = j.get("content").and_then(|c| c.as_array()).map(|a| a.iter().filter(|c| c["type"] == "text").map(|c| crate::auth::js_text(c.get("text"))).collect::<Vec<_>>().join("")).unwrap_or_default();
    Ok(json!({ "text": text, "truncated": j.get("stop_reason").and_then(|s| s.as_str()) == Some("max_tokens") }))
}
