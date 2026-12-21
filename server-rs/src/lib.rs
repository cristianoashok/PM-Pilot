//! PM Pilot server in Rust. It answers the same addresses as the Node server in server/, so the app,
//! shim/door.js and the tests work with either. Built one area at a time (see the Tauri plan):
//! stage 2 skeleton, stage 3 accounts and sign-in; storage, access, AI and Jira follow.

pub mod access;
pub mod ai;
pub mod allow;
pub mod approvals;
pub mod asana;
pub mod audit;
pub mod auth;
pub mod config;
pub mod csp;
pub mod http;
pub mod jira;
pub mod oidc;
pub mod js;
pub mod store;

use std::net::SocketAddr;
use std::sync::Arc;

/// Builds the server for a configuration: accounts, the audit log and the routes.
pub fn app(cfg: config::Config) -> axum::Router {
    let auth = auth::Auth::open(&cfg);
    if auth.seed_demo() { eprintln!("Created the Test and demo account (sign in as testdemo). Change its password or delete it once you have your own account."); }
    let audit = audit::Audit::open(&cfg.data_dir, &auth.secret);
    let store = store::Store::open(&cfg.data_dir).unwrap_or_else(|e| { eprintln!("{e}"); std::process::exit(1) });
    let access = access::Access::open(&store);
    // installs from before project membership: every project already in the list gets the first PM or Admin as owner
    {
        let ids: Vec<String> = store.get("workspace/projects").ok().and_then(|l| l["data"]["list"].as_array().cloned()).unwrap_or_default()
            .iter().filter_map(|x| x.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string())).collect();
        if !ids.is_empty() {
            let us = auth.users.lock().unwrap().clone();
            let first = us.iter().filter(|(_, u)| u["role"] == "admin" || u["role"] == "pm").min_by(|a, b| js::str_cmp(a.1["created"].as_str().unwrap_or(""), b.1["created"].as_str().unwrap_or(""))).map(|(k, _)| k.clone());
            if let Some(f) = first { access.adopt_existing(&store, &ids, &f); }
        }
    }
    let cfg_mode = cfg.mode.clone();
    let state = Arc::new(http::App { cfg, auth, audit, store, access, approvals: approvals::Approvals::new(), audit_rate: Default::default(), http: reqwest::Client::builder().no_proxy().build().unwrap_or_default(), oidc: (cfg_mode == "oidc").then(oidc::Oidc::new) });
    axum::Router::new().fallback(http::handle).with_state(state)
}

/// Serves until the future `stop` finishes.
pub async fn serve(listener: tokio::net::TcpListener, router: axum::Router, stop: impl std::future::Future<Output = ()> + Send + 'static) -> std::io::Result<()> {
    axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).with_graceful_shutdown(stop).await
}
