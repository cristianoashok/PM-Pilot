//! Content Security Policy, the same as server/lib/csp.js: the page may run only its own files and the inline
//! scripts whose SHA-256 is listed. No eval, no plugins, no framing.

use base64::Engine;
use sha2::{Digest, Sha256};

const AI_HOSTS: [&str; 4] = ["https://api.anthropic.com", "https://api.openai.com", "https://generativelanguage.googleapis.com", "https://openrouter.ai"];
const LOCAL_AI: [&str; 4] = ["http://localhost:11434", "http://127.0.0.1:11434", "http://localhost:1234", "http://127.0.0.1:1234"];

fn hash(s: &str) -> String {
    format!("'sha256-{}'", base64::engine::general_purpose::STANDARD.encode(Sha256::digest(s.as_bytes())))
}

/// Inline scripts: `<script ...>` tags with no ` src=` in the tag, as the JavaScript regex
/// /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi finds them.
pub fn inline_scripts(html: &str) -> Vec<&str> {
    let lower = html.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(off) = lower[i..].find("<script") {
        let start = i + off;
        let after = start + "<script".len();
        let Some(gt) = lower[after..].find('>') else { break };
        let tag = &lower[after..after + gt];
        let has_src = tag.char_indices().any(|(j, c)| c.is_whitespace() && tag[j + c.len_utf8()..].starts_with("src="));
        if has_src { i = after; continue; }
        let body_start = after + gt + 1;
        let Some(end_off) = lower[body_start..].find("</script>") else { i = after; continue };
        let body = &html[body_start..body_start + end_off];
        if !body.trim().is_empty() { out.push(body); }
        i = body_start + end_off + "</script>".len();
    }
    out
}

pub fn build(html: &str, extra_connect: &str) -> String {
    let scripts: Vec<String> = inline_scripts(html).into_iter().map(hash).collect();
    let mut connect: Vec<String> = vec!["'self'".into()];
    connect.extend(AI_HOSTS.iter().map(|s| s.to_string()));
    connect.extend(LOCAL_AI.iter().map(|s| s.to_string()));
    connect.extend(extra_connect.split(|c: char| c.is_whitespace() || c == ',').filter(|s| !s.is_empty()).map(|s| s.to_string()));
    let d = [
        ("default-src", "'self'".to_string()),
        ("script-src", format!("'self' 'wasm-unsafe-eval' {}", scripts.join(" "))),
        ("style-src", "'self' 'unsafe-inline'".into()),
        ("img-src", "'self' data: blob:".into()),
        ("font-src", "'self' data:".into()),
        ("connect-src", connect.join(" ")),
        ("worker-src", "'self' blob:".into()),
        ("object-src", "'none'".into()),
        ("base-uri", "'self'".into()),
        ("form-action", "'self'".into()),
        ("frame-ancestors", "'none'".into()),
    ];
    d.iter().map(|(k, v)| format!("{k} {v}")).collect::<Vec<_>>().join("; ")
}
