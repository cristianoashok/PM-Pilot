// PM Pilot desktop app (Tauri). The window shows the PM Pilot page; the server (server-rs, the pmp_server library)
// runs inside this same program on 127.0.0.1 on a free port. Keys: see keys.rs. Updates: GitHub Releases, signed.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod keys;

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

const ZOOM_DEFAULT: f64 = 0.9;
const ZOOM_MIN: f64 = 0.5;
const ZOOM_MAX: f64 = 2.0;

/// The built-in server while it runs.
struct Server(Mutex<Option<pmp_server::desktop::Running>>);

/// Where PM Pilot keeps its files: the same folder the Electron build used (%APPDATA%\PM Pilot on Windows),
/// so projects, accounts, settings.json and pmpilot.env carry over without copying.
fn home_dir(app: &tauri::AppHandle) -> PathBuf {
    let base = app.path().data_dir().unwrap_or_else(|_| std::env::temp_dir());
    base.join("PM Pilot")
}

fn read_settings(home: &Path) -> Value {
    fs::read_to_string(home.join("settings.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_else(|| json!({}))
}

fn save_settings(home: &Path, patch: Value) {
    let mut s = read_settings(home);
    if let (Some(obj), Some(p)) = (s.as_object_mut(), patch.as_object()) {
        for (k, v) in p { obj.insert(k.clone(), v.clone()); }
    }
    let _ = fs::create_dir_all(home);
    let _ = fs::write(home.join("settings.json"), s.to_string());
}

fn zoom_now(home: &Path) -> f64 {
    match read_settings(home).get("zoom").and_then(|z| z.as_f64()) {
        Some(z) if (ZOOM_MIN..=ZOOM_MAX).contains(&z) => z,
        _ => ZOOM_DEFAULT,
    }
}

/// Ctrl + / Ctrl - / Ctrl 0 from the page: change the zoom, remember it, and tell the page the new value.
#[tauri::command]
fn pmp_zoom(window: tauri::WebviewWindow, app: tauri::AppHandle, delta: f64) -> f64 {
    let home = home_dir(&app);
    let z = if delta == 0.0 { ZOOM_DEFAULT } else { zoom_now(&home) + delta };
    let z = (z.clamp(ZOOM_MIN, ZOOM_MAX) * 100.0).round() / 100.0;
    let _ = window.set_zoom(z);
    save_settings(&home, json!({ "zoom": z }));
    z
}

/// The page's Download buttons: the page reads the file it made and hands it over; this asks where to save it
/// (opening in the folder used last time) and writes it. None when the person cancels.
#[tauri::command]
async fn pmp_save(window: tauri::WebviewWindow, app: tauri::AppHandle, name: String, data: String) -> Result<Option<String>, String> {
    use base64::Engine;
    use tauri_plugin_dialog::DialogExt;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.as_bytes()).map_err(|_| "The file could not be read.".to_string())?;
    let home = home_dir(&app);
    // only a file name: no folders, and nothing Windows refuses in a name
    let clean: String = name.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c }).collect();
    let clean = clean.trim().trim_matches('.').to_string();
    let clean = if clean.is_empty() { "download".to_string() } else { clean };
    let dir = read_settings(&home).get("saveDir").and_then(|v| v.as_str()).map(PathBuf::from).filter(|d| d.is_dir())
        .or_else(|| app.path().download_dir().ok());
    let mut d = app.dialog().file().set_title("Save").set_file_name(&clean).set_parent(&window);
    if let Some(dir) = dir { d = d.set_directory(dir); }
    if let Some(ext) = Path::new(&clean).extension().map(|e| e.to_string_lossy().into_owned()) { d = d.add_filter(ext.to_uppercase(), &[ext.as_str()]); }
    let (tx, rx) = tokio::sync::oneshot::channel();
    d.save_file(move |p| { let _ = tx.send(p); });
    let Some(chosen) = rx.await.ok().flatten() else { return Ok(None) };
    let path = chosen.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, bytes).map_err(|e| format!("Could not save the file: {e}"))?;
    if let Some(p) = path.parent() { save_settings(&home, json!({ "saveDir": p.to_string_lossy() })); }
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Errors from the page, written to the PM Pilot folder (page.log) so a blank screen can be explained.
#[tauri::command]
fn pmp_log(app: tauri::AppHandle, text: String) {
    let home = home_dir(&app);
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(home.join("page.log")) {
        let t: String = text.chars().take(2000).collect();
        let _ = writeln!(f, "{t}");
    }
}

/// The app's page files (app/ and shim/): bundled with the app, or (while developing) the repository itself.
fn app_root(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(r) = app.path().resource_dir() {
        if r.join("app").join("index.html").exists() { return r; }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
}

/// Starts the built-in server inside this program, on this computer only, on a free port.
fn start_server(app: &tauri::AppHandle, home: &Path) -> Result<String, String> {
    let _ = fs::create_dir_all(home.join("data"));
    let mut env: HashMap<String, String> = std::env::vars().collect();
    env.extend(keys::settings(&home.join("pmpilot.env")));
    env.insert("PMP_DATA_DIR".into(), home.join("data").to_string_lossy().into_owned());
    let root = app_root(app);
    let running = tauri::async_runtime::block_on(pmp_server::desktop::start(root, env)).map_err(|e| format!("Could not start the built-in server: {e}"))?;
    let url = running.url.clone();
    if let Some(s) = app.try_state::<Server>() { *s.0.lock().unwrap() = Some(running); }
    Ok(url)
}

/// Closing the window: the server stops taking requests and finishes the ones in progress.
fn stop_server(app: &tauri::AppHandle) {
    if let Some(s) = app.try_state::<Server>() {
        if let Some(r) = s.0.lock().ok().and_then(|mut g| g.take()) { tauri::async_runtime::block_on(r.stop()); }
    }
}

/// Looks for a newer version on GitHub Releases a little after start. When there is one, it asks before installing.
fn check_for_update(app: tauri::AppHandle) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    use tauri_plugin_updater::UpdaterExt;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(8)).await;
        let Ok(updater) = app.updater() else { return };
        let Ok(Some(update)) = updater.check().await else { return };
        let ask = format!("PM Pilot {} is ready (you have {}). Install it now? PM Pilot closes, updates and opens again; your projects are kept.", update.version, update.current_version);
        let app2 = app.clone();
        app.dialog().message(ask).title("Update PM Pilot").buttons(MessageDialogButtons::OkCancelCustom("Install and restart".into(), "Later".into()))
            .show(move |yes| {
                if !yes { return; }
                tauri::async_runtime::spawn(async move {
                    match update.download_and_install(|_, _| {}, || {}).await {
                        Ok(()) => { stop_server(&app2); app2.restart(); }
                        Err(e) => { app2.dialog().message(format!("The update could not be installed: {e}")).title("Update PM Pilot").show(|_| {}); }
                    }
                });
            });
    });
}

fn origin_of(u: &Url) -> String { u.origin().ascii_serialization() }

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.show(); let _ = w.set_focus(); }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Server(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![pmp_zoom, pmp_log, pmp_save])
        .setup(|app| {
            let handle = app.handle().clone();
            let home = home_dir(&handle);
            let zoom = zoom_now(&home);
            let bridge = include_str!("bridge.js").replace("__PMP_ZOOM__", &zoom.to_string());
            let allowed: std::sync::Arc<Mutex<Option<String>>> = std::sync::Arc::new(Mutex::new(None));
            let nav_allowed = allowed.clone();
            let nav_handle = handle.clone();
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("PM Pilot")
                .inner_size(1366.0, 860.0)
                .min_inner_size(900.0, 600.0)
                .decorations(false)
                .background_color(tauri::window::Color(0x11, 0x11, 0x13, 0xff))
                .zoom_hotkeys_enabled(false)
                .initialization_script(&bridge)
                .on_navigation(move |url| {
                    // the window only ever shows PM Pilot: its own start page and its server; anything else opens in the browser
                    if url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost") { return true; }
                    let ok = nav_allowed.lock().ok().and_then(|a| a.clone()).map(|o| o == origin_of(url)).unwrap_or(false);
                    if !ok && (url.scheme() == "http" || url.scheme() == "https") { let _ = nav_handle.opener().open_url(url.as_str(), None::<&str>); }
                    ok
                })
                .build()?;
            let _ = win.set_zoom(zoom);
            if !cfg!(debug_assertions) { check_for_update(handle.clone()); }

            std::thread::spawn(move || {
                let remote = std::env::var("PMP_REMOTE_URL").ok().filter(|s| !s.trim().is_empty())
                    .or_else(|| read_settings(&home).get("remoteUrl").and_then(|v| v.as_str()).map(|s| s.to_string()).filter(|s| !s.trim().is_empty()));
                let target = match remote {
                    Some(r) => Ok(r.trim_end_matches('/').to_string()),
                    None => start_server(&handle, &home),
                };
                let Some(w) = handle.get_webview_window("main") else { return };
                match target.and_then(|u| Url::parse(&(u + "/")).map_err(|e| e.to_string())) {
                    Ok(url) => {
                        // a shared PM Pilot server (PMP_REMOTE_URL) may use the same window controls as the built-in one
                        if !url.host_str().map(|h| h == "127.0.0.1").unwrap_or(false) {
                            let cap = tauri::ipc::CapabilityBuilder::new("remote-server")
                                .remote(format!("{}/*", origin_of(&url)))
                                .window("main")
                                .permission("core:default")
                                .permission("core:window:allow-start-dragging")
                                .permission("core:window:allow-minimize")
                                .permission("core:window:allow-toggle-maximize")
                                .permission("core:window:allow-is-maximized")
                                .permission("core:window:allow-close")
                                .permission("core:window:allow-set-fullscreen")
                                .permission("core:window:allow-is-fullscreen")
                                .permission("opener:allow-open-url")
                                .permission("allow-pmp-zoom")
                                .permission("allow-pmp-log");
                            let _ = handle.add_capability(cap);
                        }
                        *allowed.lock().unwrap() = Some(origin_of(&url));
                        let _ = w.navigate(url);
                    }
                    Err(e) => {
                        let msg = serde_json::to_string(&e).unwrap_or_default();
                        let _ = w.eval(&format!("window.pmpShowError && window.pmpShowError({msg})"));
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("PM Pilot could not open its window");

    app.run(|handle, event| {
        if let RunEvent::Exit = event { stop_server(handle); }
    });
}
