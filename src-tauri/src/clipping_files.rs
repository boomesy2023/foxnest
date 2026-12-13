//! Filesystem helpers for locally stored clipping attachments.
//!
//! Paths are always constrained to the app's clippings directory so the
//! webview cannot use these commands to open or delete arbitrary files.

use std::path::PathBuf;

use tauri::{AppHandle, Manager, WebviewWindow};

fn clipping_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data directory: {e}"))?
        .join("clippings");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("failed to create clipping directory: {e}"))?;
    Ok(dir)
}

fn resolve_clipping_path(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let dir = clipping_dir(app)?;
    let target = PathBuf::from(path);
    if !target.starts_with(&dir) {
        return Err("拒绝操作剪藏目录之外的文件".into());
    }
    Ok(target)
}

#[tauri::command]
pub fn delete_clipping_file(
    window: WebviewWindow,
    app: AppHandle,
    path: String,
) -> Result<(), String> {
    super::require_main_window(&window)?;
    let target = resolve_clipping_path(&app, &path)?;
    if target.is_file() {
        std::fs::remove_file(&target)
            .map_err(|e| format!("failed to delete clipping file: {e}"))?;
    }
    Ok(())
}

/// Open a local clipping file with the system default application.
///
/// Uses the OS shell directly instead of the `opener` plugin so it is not
/// subject to that plugin's ACL.
#[tauri::command]
pub fn open_clipping_file(
    window: WebviewWindow,
    app: AppHandle,
    path: String,
) -> Result<(), String> {
    super::require_main_window(&window)?;
    let target = resolve_clipping_path(&app, &path)?;
    if !target.is_file() {
        return Err(format!("文件不存在：{}", target.display()));
    }

    #[cfg(target_os = "android")]
    {
        use tauri_plugin_opener::OpenerExt;
        return app
            .opener()
            .open_path(target.to_string_lossy().to_string(), None::<&str>)
            .map_err(|e| format!("无法用系统应用打开文件：{e}"));
    }

    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        #[cfg(target_os = "macos")]
        let result = std::process::Command::new("open").arg(&target).spawn();
        #[cfg(target_os = "windows")]
        let result = std::process::Command::new("cmd")
            .args(["/C", "start", "", &path])
            .spawn();
        #[cfg(target_os = "linux")]
        let result = std::process::Command::new("xdg-open").arg(&target).spawn();

        return result.map(|_| ()).map_err(|e| format!("无法用系统应用打开文件：{e}"));
    }

    #[cfg(not(any(
        target_os = "android",
        target_os = "macos",
        target_os = "windows",
        target_os = "linux"
    )))]
    return Err("当前平台不支持打开本地文件".into());
}
