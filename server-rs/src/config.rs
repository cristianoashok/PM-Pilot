//! Settings, read from the environment the same way server/index.js (configFromEnv) reads them.

use std::collections::HashMap;
use std::path::PathBuf;

#[derive(Clone, Debug)]
pub struct Config {
    pub mode: String,
    pub port: u16,
    pub host: String,
    pub base_url: String,
    pub data_dir: PathBuf,
    pub app_dir: PathBuf,
    pub shim_file: PathBuf,
    pub session_hours: f64,
    pub session_secret: String,
    pub secure: bool,
    pub oidc_session_minutes: f64,
    pub connect_src: String,
    pub anthropic_key: String,
    pub anthropic_base: String,
    pub tiers: [(String, String); 3],
    pub jira_site: String,
    pub jira_email: String,
    pub jira_token: String,
    pub asana_token: String,
    pub asana_base: String,
    pub jira_on: bool,
    pub asana_on: bool,
    pub seed_demo: bool,
    pub oidc: OidcConfig,
}

/// Company sign-in settings (OIDC_*), the same names and defaults as the Node server
#[derive(Clone, Debug, Default)]
pub struct OidcConfig {
    pub issuer: String,
    pub client_id: String,
    pub client_secret: String,
    pub scope: String,
    pub role_claim: String,
    pub require_email_verified: bool,
    pub admin_values: Vec<String>,
    pub pm_values: Vec<String>,
    pub management_values: Vec<String>,
}

/// "a, b,,c" -> ["a", "b", "c"]
fn list(s: &str) -> Vec<String> { s.split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect() }

fn num(env: &HashMap<String, String>, k: &str) -> Option<f64> {
    env.get(k).and_then(|v| v.trim().parse::<f64>().ok()).filter(|n| *n != 0.0 && n.is_finite())
}

impl Config {
    /// `root` is the folder that holds app/ and shim/ (the repository, or the installed app's resources).
    pub fn from_env(env: &HashMap<String, String>, root: PathBuf) -> Config {
        let port = num(env, "PORT").map(|n| n as u16).unwrap_or(3000);
        let base = env.get("BASE_URL").cloned().unwrap_or_default();
        let base_url = if base.is_empty() { format!("http://localhost:{port}") } else { base.trim_end_matches('/').to_string() };
        let data_dir = env.get("DATA_DIR").filter(|s| !s.is_empty()).map(PathBuf::from)
            .unwrap_or_else(|| std::env::current_dir().unwrap_or_default().join("data"));
        Config {
            mode: env.get("AUTH_MODE").filter(|s| !s.is_empty()).cloned().unwrap_or_else(|| "local".into()),
            port,
            host: env.get("HOST").filter(|s| !s.is_empty()).cloned().unwrap_or_else(|| "127.0.0.1".into()),
            secure: base.starts_with("https:"),
            base_url,
            data_dir,
            app_dir: root.join("app"),
            shim_file: root.join("shim").join("door.js"),
            session_hours: num(env, "SESSION_HOURS").unwrap_or(336.0),
            session_secret: env.get("SESSION_SECRET").cloned().unwrap_or_default(),
            oidc_session_minutes: num(env, "OIDC_SESSION_MINUTES").unwrap_or(60.0),
            connect_src: env.get("PMP_CONNECT_SRC").cloned().unwrap_or_default(),
            anthropic_key: env.get("ANTHROPIC_API_KEY").cloned().unwrap_or_default(),
            anthropic_base: env.get("ANTHROPIC_BASE_URL").cloned().unwrap_or_default(),
            tiers: crate::ai::tiers(env),
            jira_site: env.get("JIRA_SITE").cloned().unwrap_or_default(),
            jira_email: env.get("JIRA_EMAIL").cloned().unwrap_or_default(),
            jira_token: env.get("JIRA_API_TOKEN").cloned().unwrap_or_default(),
            asana_token: env.get("ASANA_TOKEN").cloned().unwrap_or_default(),
            asana_base: env.get("ASANA_BASE").cloned().unwrap_or_default(),
            jira_on: !env.get("JIRA_SITE").map(|s| s.is_empty()).unwrap_or(true) && !env.get("JIRA_API_TOKEN").map(|s| s.is_empty()).unwrap_or(true),
            asana_on: !env.get("ASANA_TOKEN").map(|s| s.is_empty()).unwrap_or(true),
            seed_demo: env.get("PMP_NO_SEED").map(|v| v != "1").unwrap_or(true),
            oidc: {
                let g = |k: &str, d: &str| env.get(k).filter(|s| !s.is_empty()).cloned().unwrap_or_else(|| d.to_string());
                OidcConfig {
                    issuer: g("OIDC_ISSUER", ""), client_id: g("OIDC_CLIENT_ID", ""), client_secret: g("OIDC_CLIENT_SECRET", ""),
                    scope: g("OIDC_SCOPE", "openid profile email"), role_claim: g("OIDC_ROLE_CLAIM", "roles"),
                    require_email_verified: env.get("OIDC_REQUIRE_EMAIL_VERIFIED").map(|v| v != "0").unwrap_or(true),
                    admin_values: list(&g("OIDC_ADMIN_VALUES", "admin,pm-admin")), pm_values: list(&g("OIDC_PM_VALUES", "pm,project-manager")),
                    management_values: list(&g("OIDC_MANAGEMENT_VALUES", "management")),
                }
            },
        }
    }

    /// The checks server/index.js makes before it starts: Err is the message it stops with.
    pub fn check(&self) -> Result<(), String> {
        if self.mode != "local" && self.mode != "oidc" { return Err("AUTH_MODE must be \"local\" or \"oidc\"".into()); }
        if self.mode == "oidc" && (self.oidc.issuer.is_empty() || self.oidc.client_id.is_empty()) { return Err("OIDC needs OIDC_ISSUER and OIDC_CLIENT_ID".into()); }
        Ok(())
    }

    pub fn session_hours_now(&self) -> f64 {
        if self.mode == "oidc" { self.oidc_session_minutes / 60.0 } else { self.session_hours }
    }
}
