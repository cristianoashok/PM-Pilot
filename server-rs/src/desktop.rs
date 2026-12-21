//! The server as the desktop app runs it: on this computer only (127.0.0.1), on a free port, with local accounts.
//! The Tauri window starts it inside its own program; `pm-pilot-server --desktop` starts it the same way for tests.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use tokio::sync::oneshot;

/// The settings in a pmpilot.env file: KEY=value, one per line; lines starting with # are notes.
/// Only names in capitals and underscores count.
pub fn read_env_file(path: &Path) -> Vec<(String, String)> {
    let Ok(text) = std::fs::read_to_string(path) else { return vec![] };
    text.lines().filter_map(parse_env_line).collect()
}

pub fn parse_env_line(l: &str) -> Option<(String, String)> {
    let t = l.trim();
    if t.starts_with('#') { return None; }
    let (k, v) = t.split_once('=')?;
    let k = k.trim();
    if k.is_empty() || !k.chars().all(|c| c.is_ascii_uppercase() || c == '_') { return None; }
    Some((k.to_string(), v.trim().to_string()))
}

/// A running desktop server. Dropping it, or calling stop(), ends it.
pub struct Running {
    pub url: String,
    stop: Option<oneshot::Sender<()>>,
    done: Option<tokio::task::JoinHandle<()>>,
}

impl Running {
    /// Stops taking requests, lets open ones finish (at most 1.5 seconds), then returns.
    pub async fn stop(mut self) {
        if let Some(s) = self.stop.take() { let _ = s.send(()); }
        if let Some(d) = self.done.take() { let _ = tokio::time::timeout(std::time::Duration::from_millis(1500), d).await; }
    }
}

/// Starts the server. `root` holds app/ and shim/; `env` is the settings (the process environment plus pmpilot.env).
/// The data folder comes from PMP_DATA_DIR.
pub async fn start(root: PathBuf, mut env: HashMap<String, String>) -> Result<Running, String> {
    if let Some(d) = env.get("PMP_DATA_DIR").cloned() { env.insert("DATA_DIR".into(), d); }
    env.insert("HOST".into(), "127.0.0.1".into());
    env.insert("AUTH_MODE".into(), "local".into());
    let mut cfg = crate::config::Config::from_env(&env, root);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    cfg.base_url = format!("http://127.0.0.1:{port}");
    cfg.secure = false;
    let url = cfg.base_url.clone();
    let router = crate::app(cfg).map_err(|e| e.to_string())?;
    let (tx, rx) = oneshot::channel::<()>();
    let done = tokio::spawn(async move {
        if let Err(e) = crate::serve(listener, router, async { let _ = rx.await; }).await { eprintln!("server error: {e}"); }
    });
    Ok(Running { url, stop: Some(tx), done: Some(done) })
}
