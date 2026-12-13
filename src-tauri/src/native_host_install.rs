//! One-click installation of the Chrome Native Messaging host + extension.
//!
//! Writes two things:
//!   1. The extension sources to a stable directory under the app data dir, so
//!      the user only has to load it once via chrome://extensions.
//!   2. A host manifest into Chrome's NativeMessagingHosts directory pointing
//!      at this binary, with the caller origin locked to our bundled extension.
//!
//! The extension pins its ID via the `key` field in its manifest, so the ID is
//! stable regardless of where the unpacked extension is loaded from.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, WebviewWindow};

const HOST_NAME: &str = "com.ifox.foxnest";
const ALLOWED_ORIGIN: &str = "chrome-extension://jpggjplkpiimnbmejbnconnpnbkcfbih/";

#[derive(Debug, serde::Serialize)]
pub struct InstallResult {
    pub extension_dir: String,
    pub manifest_path: String,
    pub instructions: String,
    pub already_installed: bool,
}

fn chrome_native_hosts_dir() -> Result<PathBuf, String> {
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").map_err(|e| format!("HOME missing: {e}"))?;
        Ok(PathBuf::from(home)
            .join("Library/Application Support/Google/Chrome/NativeMessagingHosts"))
    }
    #[cfg(target_os = "windows")]
    {
        // Chrome reads the registry on Windows; registry writing is out of
        // scope for this macOS-first release.
        Err("Windows 需通过注册表注册，当前版本仅支持 macOS".into())
    }
    #[cfg(target_os = "linux")]
    {
        let home = std::env::var("HOME").map_err(|e| format!("HOME missing: {e}"))?;
        Ok(PathBuf::from(home)
            .join(".config/google-chrome/NativeMessagingHosts"))
    }
}

fn extension_target_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data directory: {e}"))?
        .join("clip-extension");
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建插件目录：{e}"))?;
    Ok(dir)
}

/// Locate the source `chrome-extension` directory that ships next to the app
/// during development, or is bundled as a resource in release builds.
fn extension_source_dir(app: &AppHandle) -> Result<PathBuf, String> {
    // Bundled resource (configured in tauri.conf.json bundle.resources).
    // Tauri places relative resources under Contents/Resources/_up_ on macOS.
    if let Ok(dir) = app.path().resource_dir() {
        for candidate in [
            dir.join("chrome-extension"),
            dir.join("_up_").join("chrome-extension"),
        ] {
            if candidate.join("manifest.json").is_file() {
                return Ok(candidate);
            }
        }
    }
    // Dev fallback: repo root / chrome-extension (src-tauri is one level down).
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let candidate = manifest_dir
        .parent()
        .map(|p| p.join("chrome-extension"))
        .unwrap_or_default();
    if candidate.join("manifest.json").is_file() {
        return Ok(candidate);
    }
    Err("找不到插件源文件目录".into())
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    for entry in std::fs::read_dir(src).map_err(|e| format!("读取插件目录失败：{e}"))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name();
        // Skip junk that must not ship inside the extension.
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let from = entry.path();
        let to = dst.join(&name);
        if from.is_dir() {
            std::fs::create_dir_all(&to).map_err(|e| e.to_string())?;
            copy_dir_recursive(&from, &to)?;
        } else if from.is_file() {
            std::fs::copy(&from, &to).map_err(|e| format!("复制插件文件失败：{e}"))?;
        }
    }
    Ok(())
}

fn host_binary_path() -> Result<PathBuf, String> {
    std::env::current_exe().map_err(|e| format!("无法定位应用可执行文件：{e}"))
}

#[tauri::command]
pub fn install_native_host(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<InstallResult, String> {
    super::require_main_window(&window)?;

    let hosts_dir = chrome_native_hosts_dir()?;
    std::fs::create_dir_all(&hosts_dir).map_err(|e| format!("无法创建 Chrome 目录：{e}"))?;

    // 1. Copy extension files to a stable path.
    let target = extension_target_dir(&app)?;
    let source = extension_source_dir(&app)?;
    copy_dir_recursive(&source, &target)?;

    // 2. Write the host manifest. Chrome passes the extension origin as argv[1],
    //    which run() uses to enter Native Messaging mode.
    let manifest_path = hosts_dir.join(format!("{HOST_NAME}.json"));
    let binary = host_binary_path()?;
    let manifest = serde_json::json!({
        "name": HOST_NAME,
        "description": "Foxnest 剪藏",
        "path": binary.to_string_lossy(),
        "type": "stdio",
        "allowed_origins": [ALLOWED_ORIGIN],
    });
    let content = format!("{}\n", serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?);
    std::fs::write(&manifest_path, content).map_err(|e| format!("写入 host manifest 失败：{e}"))?;

    Ok(InstallResult {
        extension_dir: target.to_string_lossy().to_string(),
        manifest_path: manifest_path.to_string_lossy().to_string(),
        instructions: "请打开 Chrome 的 chrome://extensions，开启「开发者模式」，点「加载已解压的扩展程序」，选择上面这个插件目录。完成后刷新网页即可用图标剪藏。".into(),
        already_installed: false,
    })
}

/// Report whether the host manifest currently exists, for UI status display.
#[tauri::command]
pub fn native_host_status(window: WebviewWindow) -> Result<bool, String> {
    super::require_main_window(&window)?;
    let hosts_dir = match chrome_native_hosts_dir() {
        Ok(dir) => dir,
        Err(_) => return Ok(false),
    };
    Ok(hosts_dir.join(format!("{HOST_NAME}.json")).is_file())
}
