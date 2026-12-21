// PM Pilot desktop app (Tauri). Stage 1 of the move off Electron:
// the window is Tauri, the server is still the Node server, started with the bundled Node on this computer only.
// Later stages replace that Node server with a Rust one that answers the same addresses.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

const ZOOM_DEFAULT: f64 = 0.9;
const ZOOM_MIN: f64 = 0.5;
const ZOOM_MAX: f64 = 2.0;

/// The running Node server. Closing its input tells it to save and stop.
struct Server {
    child: Mutex<Option<Child>>,
    input: Mutex<Option<ChildStdin>>,
}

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

/// Errors from the page, written to the PM Pilot folder (page.log) so a blank screen can be explained.
#[tauri::command]
fn pmp_log(app: tauri::AppHandle, text: String) {
    let home = home_dir(&app);
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(home.join("page.log")) {
        let t: String = text.chars().take(2000).collect();
        let _ = writeln!(f, "{t}");
    }
}

/// The bundled Node: next to the app's own program, or (while developing) the one on PATH.
fn node_program() -> PathBuf {
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let p = dir.join(name);
            if p.exists() { return p; }
        }
    }
    PathBuf::from("node")
}

/// The server files: bundled with the app, or (while developing) the repository itself.
fn server_root(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(r) = app.path().resource_dir() {
        if r.join("server").join("desktop.js").exists() { return r; }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
}

/// Starts the Node server and waits for the one line that says where it listens.
fn start_server(app: &tauri::AppHandle, home: &Path) -> Result<(String, Child, ChildStdin), String> {
    let root = server_root(app);
    let _ = fs::create_dir_all(home.join("data"));
    let log = fs::File::create(home.join("server.log")).ok();
    let mut cmd = Command::new(node_program());
    cmd.arg(root.join("server").join("desktop.js"))
        .current_dir(&root)
        .env("PMP_DATA_DIR", home.join("data"))
        .env("PMP_ENV_FILE", home.join("pmpilot.env"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(match log { Some(f) => Stdio::from(f), None => Stdio::null() });
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // no console window
    }
    let mut child = cmd.spawn().map_err(|e| format!("Could not start the built-in server: {e}"))?;
    let stdin = child.stdin.take().ok_or("The built-in server has no input")?;
    let stdout = child.stdout.take().ok_or("The built-in server has no output")?;
    let (tx, rx) = mpsc::channel::<Result<String, String>>();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        let mut sent = false;
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    if !sent {
                        if let Some(u) = line.trim().strip_prefix("PMP_URL ") { let _ = tx.send(Ok(u.to_string())); sent = true; }
                        else if let Some(e) = line.trim().strip_prefix("PMP_ERROR ") { let _ = tx.send(Err(e.to_string())); sent = true; }
                    }
                }
            }
        }
        // keep reading until the server ends, so its output never fills up and blocks it
        let mut rest = Vec::new();
        let _ = reader.read_to_end(&mut rest);
        if !sent { let _ = tx.send(Err("The built-in server stopped before it was ready. Details are in server.log in the PM Pilot folder.".into())); }
    });
    match rx.recv_timeout(Duration::from_secs(60)) {
        Ok(Ok(url)) => Ok((url, child, stdin)),
        Ok(Err(e)) => { let _ = child.kill(); Err(e) }
        Err(_) => { let _ = child.kill(); Err("The built-in server did not answer within a minute.".into()) }
    }
}

fn stop_server(app: &tauri::AppHandle) {
    if let Some(s) = app.try_state::<Server>() {
        // closing the input asks the server to save and stop; it gets a moment, then it is ended
        if let Ok(mut i) = s.input.lock() { if let Some(mut w) = i.take() { let _ = w.flush(); drop(w); } }
        if let Ok(mut c) = s.child.lock() {
            if let Some(mut child) = c.take() {
                for _ in 0..30 {
                    if let Ok(Some(_)) = child.try_wait() { return; }
                    std::thread::sleep(Duration::from_millis(100));
                }
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

fn origin_of(u: &Url) -> String { u.origin().ascii_serialization() }

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.show(); let _ = w.set_focus(); }
        }))
        .plugin(tauri_plugin_opener::init())
        .manage(Server { child: Mutex::new(None), input: Mutex::new(None) })
        .invoke_handler(tauri::generate_handler![pmp_zoom, pmp_log])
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

            std::thread::spawn(move || {
                let remote = std::env::var("PMP_REMOTE_URL").ok().filter(|s| !s.trim().is_empty())
                    .or_else(|| read_settings(&home).get("remoteUrl").and_then(|v| v.as_str()).map(|s| s.to_string()).filter(|s| !s.trim().is_empty()));
                let target = match remote {
                    Some(r) => Ok(r.trim_end_matches('/').to_string()),
                    None => start_server(&handle, &home).map(|(url, child, input)| {
                        if let Some(s) = handle.try_state::<Server>() {
                            *s.child.lock().unwrap() = Some(child);
                            *s.input.lock().unwrap() = Some(input);
                        }
                        url
                    }),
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
