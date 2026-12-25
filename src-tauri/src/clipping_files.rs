//! Filesystem helpers for locally stored clipping attachments.
//!
//! Paths are always constrained to the app's clippings directory so the
//! webview cannot use these commands to open or delete arbitrary files.

use std::path::PathBuf;

use tauri::{AppHandle, Manager, WebviewWindow};

fn clipping_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data directory: {e}"))?;
    // On Android the Kotlin share handler writes to `filesDir/clippings`.
    // Tauri's app_data_dir() resolves to dataDir, so append `files` there to
    // keep the share-sheet, preview and delete paths pointing at one folder.
    // Desktop keeps the historical `app_data_dir()/clippings` location.
    #[cfg(target_os = "android")]
    let dir = base.join("files").join("clippings");
    #[cfg(not(target_os = "android"))]
    let dir = base.join("clippings");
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

/// Copy a user-picked local file into the app's clippings directory so manual
/// add (image / video / PDF / HTML) shares the same storage, preview and
/// delete path as share-sheet and browser-extension clippings.
/// Returns the sandbox path and a best-effort MIME type derived from the
/// extension. The source may be anywhere (it is chosen by the user via the
/// open dialog); the destination is always forced inside the clippings dir.
#[tauri::command]
pub fn save_clipping_file(
    window: WebviewWindow,
    app: AppHandle,
    source_path: String,
) -> Result<SaveClippingResult, String> {
    super::require_main_window(&window)?;
    let source = std::path::PathBuf::from(&source_path);
    if !source.is_file() {
        return Err("选择的文件不存在".into());
    }
    let file_name = source
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "无法读取文件名".to_string())?;

    // Avoid overwriting an existing attachment with the same name.
    let dir = clipping_dir(&app)?;
    let mut dest = dir.join(file_name);
    if dest.exists() {
        let stem = std::path::Path::new(file_name)
            .file_stem()
            .and_then(|n| n.to_str())
            .unwrap_or("file");
        let ext = std::path::Path::new(file_name)
            .extension()
            .and_then(|n| n.to_str())
            .unwrap_or("");
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let candidate = if ext.is_empty() {
            format!("{}_{}", stem, stamp)
        } else {
            format!("{}_{}.{}", stem, stamp, ext)
        };
        dest = dir.join(candidate);
    }

    std::fs::copy(&source, &dest)
        .map_err(|e| format!("保存文件失败：{e}"))?;

    let mime = mime_from_name(
        dest.to_str().unwrap_or_default(),
    );
    Ok(SaveClippingResult {
        path: dest.to_string_lossy().into_owned(),
        mime_type: mime,
    })
}

#[derive(serde::Serialize)]
pub struct SaveClippingResult {
    pub path: String,
    pub mime_type: String,
}

fn mime_from_name(name: &str) -> String {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".png") {
        "image/png".into()
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg".into()
    } else if lower.ends_with(".gif") {
        "image/gif".into()
    } else if lower.ends_with(".webp") {
        "image/webp".into()
    } else if lower.ends_with(".mp4") {
        "video/mp4".into()
    } else if lower.ends_with(".mov") {
        "video/quicktime".into()
    } else if lower.ends_with(".webm") {
        "video/webm".into()
    } else if lower.ends_with(".pdf") {
        "application/pdf".into()
    } else if lower.ends_with(".html") || lower.ends_with(".htm") {
        "text/html".into()
    } else if lower.ends_with(".txt") || lower.ends_with(".md") {
        "text/plain".into()
    } else {
        "application/octet-stream".into()
    }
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
/// Uses the OS launcher directly instead of the `opener` plugin so it is not
/// subject to that plugin's ACL. On Windows `open::that` calls ShellExecuteW
/// rather than `cmd.exe`, so filenames containing shell metacharacters cannot
/// be interpreted as commands.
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
        // The opener plugin turns a bare path into a file:// URL, which Android
        // forbids sharing across apps. Use our plugin's FileProvider instead so
        // the viewer receives a temporary content:// URI.
        use tauri_plugin_foxnest_audio::{FoxnestAudioExt, OpenClippingRequest};
        return app
            .foxnest_audio()
            .open_clipping(OpenClippingRequest {
                path: target.to_string_lossy().into_owned(),
            })
            .map_err(|e| format!("无法用系统应用打开文件：{e}"));
    }

    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        #[cfg(target_os = "macos")]
        let result = std::process::Command::new("open").arg(&target).spawn().map(|_| ());
        #[cfg(target_os = "windows")]
        let result = open::that(&target);
        #[cfg(target_os = "linux")]
        let result = std::process::Command::new("xdg-open").arg(&target).spawn().map(|_| ());

        return result.map_err(|e| format!("无法用系统应用打开文件：{e}"));
    }

    #[cfg(not(any(
        target_os = "android",
        target_os = "macos",
        target_os = "windows",
        target_os = "linux"
    )))]
    return Err("当前平台不支持打开本地文件".into());
}
