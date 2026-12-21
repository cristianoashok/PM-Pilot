//! API keys. pmpilot.env in the PM Pilot folder holds the settings (JIRA_SITE=..., ANTHROPIC_API_KEY=..., one per line).
//! On Windows the secret ones are moved into Windows Credential Manager each time the app starts, and blanked in the
//! file: the key itself never stays on disk as plain text. To change a key, type the new one into the file again;
//! it moves at the next start. To remove one, delete "<NAME>.PM Pilot" in Credential Manager (Windows Credentials).
//! Elsewhere (Linux, while developing) the file is read as it is.

use std::collections::HashMap;
use std::path::Path;

/// the settings that are secrets
pub const SECRETS: [&str; 3] = ["ANTHROPIC_API_KEY", "JIRA_API_TOKEN", "ASANA_TOKEN"];

const NOTE: &str = "# PM Pilot moves ANTHROPIC_API_KEY, JIRA_API_TOKEN and ASANA_TOKEN into Windows Credential Manager when it starts, and blanks them here. To change one, type the new value here again.";

/// The settings for the server: the file's values, with each secret taken from the credential store when the file has none.
pub fn settings(env_file: &Path) -> HashMap<String, String> {
    let mut out: HashMap<String, String> = pmp_server::desktop::read_env_file(env_file).into_iter().collect();
    if store::available() {
        move_secrets(env_file, &store::set);
        for k in SECRETS {
            let in_file = out.get(k).map(|v| !v.is_empty()).unwrap_or(false);
            if !in_file { if let Some(v) = store::get(k) { out.insert(k.to_string(), v); } }
        }
    }
    out
}

/// Each secret with a value in the file goes into the store; once stored, its line in the file is blanked.
pub fn move_secrets(env_file: &Path, set: &dyn Fn(&str, &str) -> bool) {
    let Ok(text) = std::fs::read_to_string(env_file) else { return };
    let mut changed = false;
    let mut lines: Vec<String> = text.lines().map(|l| {
        if let Some((k, v)) = pmp_server::desktop::parse_env_line(l) {
            if SECRETS.contains(&k.as_str()) && !v.is_empty() && set(&k, &v) { changed = true; return format!("{k}="); }
        }
        l.to_string()
    }).collect();
    if !changed { return; }
    if !lines.iter().any(|l| l == NOTE) { lines.insert(0, NOTE.to_string()); }
    let tmp = env_file.with_extension("env.tmp");
    if std::fs::write(&tmp, lines.join("\r\n") + "\r\n").is_ok() { let _ = std::fs::rename(&tmp, env_file); }
}

#[cfg(windows)]
mod store {
    const SERVICE: &str = "PM Pilot";
    pub fn available() -> bool { true }
    pub fn get(k: &str) -> Option<String> { keyring::Entry::new(SERVICE, k).ok()?.get_password().ok().filter(|v| !v.is_empty()) }
    /// true when the value is stored and reads back the same
    pub fn set(k: &str, v: &str) -> bool {
        let Ok(e) = keyring::Entry::new(SERVICE, k) else { return false };
        e.set_password(v).is_ok() && e.get_password().ok().as_deref() == Some(v)
    }
}

#[cfg(not(windows))]
mod store {
    pub fn available() -> bool { false }
    pub fn get(_k: &str) -> Option<String> { None }
    pub fn set(_k: &str, _v: &str) -> bool { false }
}
