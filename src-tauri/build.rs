fn main() {
    // the page is served by the built-in server (a 127.0.0.1 address), so the app commands it may call are listed here
    // and allowed in capabilities/default.json; nothing else from the page reaches the app
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["pmp_zoom", "pmp_log", "pmp_save"])),
    )
    .expect("failed to run the Tauri build step");
}
