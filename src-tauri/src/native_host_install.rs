//! One-click installation of the Chrome Native Messaging host + extension.
//!
//! Writes two things:
//!   1. The extension sources to a stable directory under the app data dir, so
//!      the user only has to load it once via chrome://extensions.
//!   2. A host manifest pointing at this binary, with the caller origin locked
//!      to our bundled extension:
//!      - macOS / Linux: manifest file in Chrome's NativeMessagingHosts dir.
//!      - Windows: manifest in the app data dir, registered via HKCU registry
//!        (`Software\Google\Chrome\NativeMessagingHosts\<host name>`).
//!
//! The extension pins its ID via the `key` field in its manifest, so the ID is
//! stable regardless of where the unpacked extension is loaded from.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, WebviewWindow};

const HOST_NAME: &str = "com.ifox.foxnest";
const ALLOWED_ORIGIN: &str = "chrome-extension://jpggjplkpiimnbmejbnconnpnbkcfbih/";

#[cfg(target_os = "windows")]
const CHROME_HOSTS_REGISTRY_KEY: &str = r"Software\Google\Chrome\NativeMessagingHosts";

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
        // Chrome on Windows discovers hosts through the registry, so the
        // manifest lives in the app's own data directory instead.
        Err("Windows uses registry registration".into())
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

#[cfg(target_os = "windows")]
fn register_windows_host(manifest_path: &Path) -> Result<(), String> {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;

    let key_path = format!("{CHROME_HOSTS_REGISTRY_KEY}\\{HOST_NAME}");
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = hkcu
        .create_subkey(&key_path)
        .map_err(|e| format!("无法创建 Chrome 原生主机注册表项：{e}"))?;
    let path = manifest_path.to_string_lossy().into_owned();
    key.set_value("", &path)
        .map_err(|e| format!("无法写入 Chrome 原生主机注册表项：{e}"))
}

#[cfg(target_os = "windows")]
fn windows_host_registered() -> bool {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;

    let key_path = format!("{CHROME_HOSTS_REGISTRY_KEY}\\{HOST_NAME}");
    let Ok(hkcu) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(&key_path) else {
        return false;
    };
    let Ok(path) = hkcu.get_value::<String, _>("") else {
        return false;
    };
    PathBuf::from(path).is_file()
}

#[tauri::command]
pub fn install_native_host(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<InstallResult, String> {
    super::require_main_window(&window)?;

    // 1. Copy extension files to a stable path.
    let target = extension_target_dir(&app)?;
    let source = extension_source_dir(&app)?;
    copy_dir_recursive(&source, &target)?;

    // 2. Write the host manifest. Chrome passes the extension origin as argv[1],
    //    which run() uses to enter Native Messaging mode.
    #[cfg(not(target_os = "windows"))]
    let manifest_path = {
        let hosts_dir = chrome_native_hosts_dir()?;
        std::fs::create_dir_all(&hosts_dir).map_err(|e| format!("无法创建 Chrome 目录：{e}"))?;
        hosts_dir.join(format!("{HOST_NAME}.json"))
    };
    #[cfg(target_os = "windows")]
    let manifest_path = target.join(format!("{HOST_NAME}.json"));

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

    #[cfg(target_os = "windows")]
    register_windows_host(&manifest_path)?;

    Ok(InstallResult {
        extension_dir: target.to_string_lossy().to_string(),
        manifest_path: manifest_path.to_string_lossy().to_string(),
        instructions: "请打开 Chrome 的 chrome://extensions，开启「开发者模式」，点「加载已解压的扩展程序」，选择上面这个插件目录。完成后刷新网页即可用图标剪藏。".into(),
        already_installed: false,
    })
}

/// Report whether the host manifest is registered, for UI status display.
#[tauri::command]
pub fn native_host_status(window: WebviewWindow) -> Result<bool, String> {
    super::require_main_window(&window)?;
    #[cfg(target_os = "windows")]
    {
        Ok(windows_host_registered())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let hosts_dir = match chrome_native_hosts_dir() {
            Ok(dir) => dir,
            Err(_) => return Ok(false),
        };
        Ok(hosts_dir.join(format!("{HOST_NAME}.json")).is_file())
    }
}
