//! PM Pilot server in Rust. It answers the same addresses as the Node server in server/, so the app,
//! shim/door.js and the tests work with either. Built one area at a time (see the Tauri plan):
//! stage 2 skeleton, stage 3 accounts and sign-in; storage, access, AI and Jira follow.

pub mod audit;
pub mod auth;
pub mod config;
pub mod csp;
pub mod http;

use std::net::SocketAddr;
use std::sync::Arc;

/// Builds the server for a configuration: accounts, the audit log and the routes.
pub fn app(cfg: config::Config) -> axum::Router {
    let auth = auth::Auth::open(&cfg);
    if auth.seed_demo() { eprintln!("Created the Test and demo account (sign in as testdemo). Change its password or delete it once you have your own account."); }
    let audit = audit::Audit::open(&cfg.data_dir, &auth.secret);
    let state = Arc::new(http::App { cfg, auth, audit });
    axum::Router::new().fallback(http::handle).with_state(state)
}

/// Serves until the future `stop` finishes.
pub async fn serve(listener: tokio::net::TcpListener, router: axum::Router, stop: impl std::future::Future<Output = ()> + Send + 'static) -> std::io::Result<()> {
    axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).with_graceful_shutdown(stop).await
}
