//! Removing every account from a data folder (stop PM Pilot first). Project documents are not touched.
//! users.json is kept as users.json.removed-<time>; the project memberships go too (a copy is kept as
//! access.json.removed-<time>), so the next start creates only the ready-made Test and demo account.

use std::path::Path;

pub fn accounts(dir: &Path, yes: bool) -> Result<(), String> {
    let uf = dir.join("users.json");
    let users: serde_json::Map<String, serde_json::Value> = std::fs::read_to_string(&uf).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    let names: Vec<&String> = users.keys().collect();
    if names.is_empty() { println!("No accounts found in {}", dir.display()); } else { println!("Accounts that will be removed: {}", names.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", ")); }
    if !yes { if !names.is_empty() { println!("Run again with --yes to remove them."); } return Ok(()); }
    let stamp = chrono::Utc::now().timestamp_millis();
    if uf.exists() { std::fs::rename(&uf, dir.join(format!("users.json.removed-{stamp}"))).map_err(|e| e.to_string())?; }
    let af = dir.join("access.json");
    if af.exists() { std::fs::rename(&af, dir.join(format!("access.json.removed-{stamp}"))).map_err(|e| e.to_string())?; }
    let db = dir.join("pmpilot.db");
    if db.exists() {
        let c = rusqlite::Connection::open(&db).map_err(|e| e.to_string())?;
        let old: Option<String> = c.query_row("SELECT v FROM meta WHERE k='access'", [], |r| r.get(0)).ok();
        if let Some(text) = old {
            let keep = dir.join(format!("access.json.removed-{stamp}"));
            if !keep.exists() { std::fs::write(&keep, text).map_err(|e| e.to_string())?; crate::audit::restrict(&keep); }
            c.execute("DELETE FROM meta WHERE k='access'", []).map_err(|e| e.to_string())?;
        }
    }
    println!("Done. The old files were kept next to the originals with a .removed- suffix; delete them when you are sure. Start PM Pilot to get the Test and demo account.");
    Ok(())
}
