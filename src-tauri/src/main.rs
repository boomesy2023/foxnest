// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Chrome Native Messaging launches this binary with exactly one argument:
    // the caller's origin, e.g. `chrome-extension://<id>/`. Detect that to run
    // the stdio host loop directly, without booting Tauri (no window, no
    // single-instance). Normal app launches never carry a chrome-extension
    // origin, so they are unaffected.
    let is_host = std::env::args().skip(1).any(|arg| arg.starts_with("chrome-extension://"));
    if is_host {
        foxnest_lib::clip_host::run();
        return;
    }
    foxnest_lib::run()
}
