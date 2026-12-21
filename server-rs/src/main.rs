//! pm-pilot-server: the PM Pilot server in Rust.
//!   pm-pilot-server             serve on HOST:PORT (default 127.0.0.1:3000), settings from the environment and .env
//!   pm-pilot-server --desktop   serve on 127.0.0.1, a free port, print "PMP_URL http://127.0.0.1:<port>" and stop when
//!                               the input closes (how the desktop window and the tests start it, like server/desktop.js)
//! PMP_ROOT is the folder that holds app/ and shim/ (default: the current folder).

use std::collections::HashMap;
use std::path::PathBuf;

use tokio::io::AsyncReadExt;

#[tokio::main]
async fn main() {
    let desktop = std::env::args().any(|a| a == "--desktop");
    let mut env: HashMap<String, String> = std::env::vars().collect();
    if let Ok(text) = std::fs::read_to_string(".env") {
        for l in text.lines() {
            let t = l.trim();
            if t.starts_with('#') { continue; }
            if let Some((k, v)) = t.split_once('=') {
                let k = k.trim();
                if !k.is_empty() && k.chars().all(|c| c.is_ascii_uppercase() || c == '_') { env.entry(k.to_string()).or_insert_with(|| v.trim().to_string()); }
            }
        }
    }
    if desktop {
        if let Some(f) = env.get("PMP_ENV_FILE").cloned() {
            if let Ok(text) = std::fs::read_to_string(f) {
                for l in text.lines() {
                    let t = l.trim();
                    if t.starts_with('#') { continue; }
                    if let Some((k, v)) = t.split_once('=') { env.insert(k.trim().to_string(), v.trim().to_string()); }
                }
            }
        }
        if let Some(d) = env.get("PMP_DATA_DIR").cloned() { env.insert("DATA_DIR".into(), d); }
        env.insert("HOST".into(), "127.0.0.1".into());
        env.insert("AUTH_MODE".into(), "local".into());
    }
    let root = env.get("PMP_ROOT").map(PathBuf::from).unwrap_or_else(|| std::env::current_dir().unwrap_or_default());
    let mut cfg = pmp_server::config::Config::from_env(&env, root);
    if let Err(e) = cfg.check() { eprintln!("{e}"); std::process::exit(1); }
    let addr = format!("{}:{}", cfg.host, if desktop { 0 } else { cfg.port });
    let listener = match tokio::net::TcpListener::bind(&addr).await {
        Ok(l) => l,
        Err(e) => { if desktop { println!("PMP_ERROR {e}"); } else { eprintln!("Could not listen on {addr}: {e}"); } std::process::exit(1); }
    };
    if desktop {
        let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
        cfg.base_url = format!("http://127.0.0.1:{port}");
        cfg.secure = false;
    }
    let router = pmp_server::app(cfg.clone());
    if desktop { println!("PMP_URL {}", cfg.base_url); } else { eprintln!("PM Pilot on {} (sign-in: {}, Rust server)", cfg.base_url, cfg.mode); }
    let stop = async move {
        if desktop {
            // the window (or a test) closes our input when it is done
            let mut buf = [0u8; 64];
            let mut stdin = tokio::io::stdin();
            loop { match stdin.read(&mut buf).await { Ok(0) | Err(_) => break, Ok(_) => {} } }
            // open connections get a moment to finish, then the program ends
            tokio::spawn(async { tokio::time::sleep(std::time::Duration::from_millis(1500)).await; std::process::exit(0); });
        } else {
            let _ = tokio::signal::ctrl_c().await;
        }
    };
    if let Err(e) = pmp_server::serve(listener, router, stop).await { eprintln!("server error: {e}"); }
}
