//! pm-pilot-server: the PM Pilot server.
//!   pm-pilot-server             serve on HOST:PORT (default 127.0.0.1:3000), settings from the environment and .env
//!   pm-pilot-server --desktop   serve on 127.0.0.1, a free port, print "PMP_URL http://127.0.0.1:<port>" and stop when
//!                               the input closes (how the tests start it; the desktop app runs the same code in-process)
//!   pm-pilot-server --reset-accounts <data folder> [--yes]
//!                               lists the accounts in a data folder; with --yes removes them and every project
//!                               membership (copies are kept), so the next start creates only Test and demo
//! PMP_ROOT is the folder that holds app/ and shim/ (default: the current folder).

use std::collections::HashMap;
use std::path::PathBuf;

use tokio::io::AsyncReadExt;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(i) = args.iter().position(|a| a == "--reset-accounts") {
        let Some(dir) = args.get(i + 1).filter(|d| !d.starts_with("--")) else { eprintln!("Usage: pm-pilot-server --reset-accounts <data folder> [--yes]"); std::process::exit(1) };
        if let Err(e) = pmp_server::reset::accounts(std::path::Path::new(dir), args.iter().any(|a| a == "--yes")) { eprintln!("{e}"); std::process::exit(1); }
        return;
    }
    let desktop = args.iter().any(|a| a == "--desktop");
    let mut env: HashMap<String, String> = std::env::vars().collect();
    let root = env.get("PMP_ROOT").map(PathBuf::from).unwrap_or_else(|| std::env::current_dir().unwrap_or_default());

    if desktop {
        // settings from PMP_ENV_FILE (pmpilot.env) win over the environment
        if let Some(f) = env.get("PMP_ENV_FILE").cloned() { for (k, v) in pmp_server::desktop::read_env_file(std::path::Path::new(&f)) { env.insert(k, v); } }
        let running = match pmp_server::desktop::start(root, env).await {
            Ok(r) => r,
            Err(e) => { println!("PMP_ERROR {e}"); std::process::exit(1); }
        };
        println!("PMP_URL {}", running.url);
        // the caller closes our input when it is done
        let mut buf = [0u8; 64];
        let mut stdin = tokio::io::stdin();
        loop { match stdin.read(&mut buf).await { Ok(0) | Err(_) => break, Ok(_) => {} } }
        running.stop().await;
        std::process::exit(0);
    }

    // a .env file in the current folder fills in settings the environment does not have
    for (k, v) in pmp_server::desktop::read_env_file(std::path::Path::new(".env")) { env.entry(k).or_insert(v); }
    let cfg = pmp_server::config::Config::from_env(&env, root);
    if let Err(e) = cfg.check() { eprintln!("{e}"); std::process::exit(1); }
    let addr = format!("{}:{}", cfg.host, cfg.port);
    let listener = match tokio::net::TcpListener::bind(&addr).await {
        Ok(l) => l,
        Err(e) => { eprintln!("Could not listen on {addr}: {e}"); std::process::exit(1); }
    };
    let router = match pmp_server::app(cfg.clone()) { Ok(r) => r, Err(e) => { eprintln!("{e}"); std::process::exit(1); } };
    eprintln!("PM Pilot on {} (sign-in: {}, AI: {}, Jira: {}, Asana: {})", cfg.base_url, cfg.mode, onoff(!cfg.anthropic_key.is_empty()), onoff(!cfg.jira_token.is_empty()), onoff(!cfg.asana_token.is_empty()));
    let stop = async {
        #[cfg(unix)]
        {
            let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signal");
            tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
        }
        #[cfg(not(unix))]
        { let _ = tokio::signal::ctrl_c().await; }
        // requests in progress get a moment to finish; idle browser connections do not hold the server open
        tokio::spawn(async { tokio::time::sleep(std::time::Duration::from_millis(1500)).await; std::process::exit(0); });
    };
    if let Err(e) = pmp_server::serve(listener, router, stop).await { eprintln!("server error: {e}"); }
}

fn onoff(b: bool) -> &'static str { if b { "on" } else { "off" } }
