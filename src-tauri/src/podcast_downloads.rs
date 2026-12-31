//! Offline podcast episode cache (Pro edition).
//!
//! Downloads are streamed to `app_data_dir()/podcast-cache` (Android:
//! `app_data_dir()/files/podcast-cache`, matching filesDir so Media3 can play
//! the local file directly). Filenames are a deterministic hex encoding of the
//! episode id, so the webview can never influence a filesystem path. Every
//! command is restricted to the main window and validates remote URLs against
//! the same SSRF rules used by `fetch_url`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use super::{require_main_window, user_agent, validate_fetch_url};

const MAX_EPISODE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_REDIRECTS: usize = 3;
const DOWNLOAD_CONNECT_TIMEOUT: Duration = Duration::from_secs(20);

static ACTIVE: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();

fn active() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    ACTIVE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PodcastCacheEntry {
    pub key: String,
    pub size: u64,
    pub modified_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PodcastCacheStatus {
    pub entries: Vec<PodcastCacheEntry>,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PodcastDownloadInfo {
    pub key: String,
    pub size: u64,
    pub modified_at: u64,
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    out
}

/// Deterministic, path-safe filename stem for an episode id. Must match
/// `encodeIdAsHex` in `pro/podcast/offlineBridge.ts`.
pub fn episode_key(id: &str) -> Result<String, String> {
    if id.is_empty() || id.len() > 256 {
        return Err("invalid episode id".into());
    }
    Ok(hex_encode(id.as_bytes()))
}

fn cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data directory: {e}"))?;
    // On Android Tauri's app_data_dir() is dataDir; Kotlin's filesDir is
    // dataDir/files. Point both the Rust cache and Media3 at the same folder.
    #[cfg(target_os = "android")]
    let dir = base.join("files").join("podcast-cache");
    #[cfg(not(target_os = "android"))]
    let dir = base.join("podcast-cache");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("failed to create podcast cache directory: {e}"))?;
    Ok(dir)
}

fn file_for_id(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let dir = cache_dir(app)?;
    Ok(dir.join(episode_key(id)?))
}

fn modified_at(path: &Path) -> u64 {
    std::fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn emit_progress(app: &AppHandle, id: &str, downloaded: u64, total: Option<u64>) {
    let _ = app.emit(
        "podcast-download-progress",
        serde_json::json!({ "id": id, "downloaded": downloaded, "total": total }),
    );
}

fn emit_done(app: &AppHandle, id: &str, size: u64) {
    let _ = app.emit("podcast-download-done", serde_json::json!({ "id": id, "size": size }));
}

fn emit_failed(app: &AppHandle, id: &str, error: &str) {
    let _ = app.emit("podcast-download-failed", serde_json::json!({ "id": id, "error": error }));
}

async fn download_stream(
    app: &AppHandle,
    id: &str,
    url: &str,
    cancel: Arc<AtomicBool>,
) -> Result<u64, String> {
    let client = reqwest::Client::builder()
        .user_agent(user_agent(app))
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(DOWNLOAD_CONNECT_TIMEOUT)
        .build()
        .map_err(|e| format!("failed to build http client: {e}"))?;

    let mut current = url.to_string();
    let mut response = None;
    for _ in 0..=MAX_REDIRECTS {
        validate_fetch_url(&current)?;
        let resp = client
            .get(&current)
            .send()
            .await
            .map_err(|e| format!("download request failed: {e}"))?;
        if resp.status().is_redirection() {
            let location = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| "redirect without location".to_string())?;
            current = reqwest::Url::parse(&current)
                .and_then(|base| base.join(location))
                .map_err(|_| "invalid redirect URL".to_string())?
                .to_string();
            continue;
        }
        if !resp.status().is_success() {
            return Err(format!("download failed with HTTP {}", resp.status().as_u16()));
        }
        response = Some(resp);
        break;
    }
    let mut response = response.ok_or_else(|| "too many redirects".to_string())?;
    let total = response.content_length();
    if let Some(len) = total {
        if len > MAX_EPISODE_BYTES {
            return Err("episode exceeds the 2 GiB download limit".into());
        }
    }

    let target = file_for_id(app, id)?;
    let dir = target
        .parent()
        .ok_or_else(|| "invalid cache path".to_string())?;
    let part = dir.join(format!("{}.part", episode_key(id)?));
    let mut file = std::fs::File::create(&part)
        .map_err(|e| format!("failed to create download file: {e}"))?;
    use std::io::Write;

    let mut downloaded: u64 = 0;
    let mut last_emit: u64 = 0;
    loop {
        if cancel.load(Ordering::Relaxed) {
            drop(file);
            let _ = std::fs::remove_file(&part);
            return Err("download cancelled".into());
        }
        let chunk = response
            .chunk()
            .await
            .map_err(|e| format!("download stream failed: {e}"))?;
        let Some(chunk) = chunk else { break };
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if downloaded > MAX_EPISODE_BYTES {
            drop(file);
            let _ = std::fs::remove_file(&part);
            return Err("episode exceeds the 2 GiB download limit".into());
        }
        file.write_all(&chunk)
            .map_err(|e| format!("failed to write download file: {e}"))?;
        if downloaded.saturating_sub(last_emit) >= 256 * 1024 {
            last_emit = downloaded;
            emit_progress(app, id, downloaded, total);
        }
    }
    file.flush()
        .map_err(|e| format!("failed to flush download file: {e}"))?;
    drop(file);
    emit_progress(app, id, downloaded, Some(downloaded));
    std::fs::rename(&part, &target)
        .map_err(|e| format!("failed to finalize download: {e}"))?;
    Ok(downloaded)
}

/// Start or resume a cached episode download. Returns immediately with file
/// info if the episode is already cached; progress arrives via Tauri events.
#[tauri::command]
pub async fn podcast_download_start(
    window: WebviewWindow,
    app: AppHandle,
    id: String,
    url: String,
) -> Result<PodcastDownloadInfo, String> {
    super::require_main_window(&window)?;
    let key = episode_key(&id)?;
    let target = file_for_id(&app, &id)?;
    if let Ok(meta) = std::fs::metadata(&target) {
        return Ok(PodcastDownloadInfo {
            key,
            size: meta.len(),
            modified_at: modified_at(&target),
        });
    }
    validate_fetch_url(&url)?;

    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut guard = active().lock().map_err(|_| "download state lock poisoned".to_string())?;
        if guard.contains_key(&id) {
            return Ok(PodcastDownloadInfo {
                key,
                size: 0,
                modified_at: 0,
            });
        }
        guard.insert(id.clone(), Arc::clone(&flag));
    }

    let task_app = app.clone();
    let task_id = id.clone();
    tauri::async_runtime::spawn(async move {
        let result = download_stream(&task_app, &task_id, &url, Arc::clone(&flag)).await;
        {
            let mut guard = active().lock().expect("download state lock poisoned");
            guard.remove(&task_id);
        }
        match result {
            Ok(size) => emit_done(&task_app, &task_id, size),
            Err(error) => emit_failed(&task_app, &task_id, &error),
        }
    });

    Ok(PodcastDownloadInfo {
        key,
        size: 0,
        modified_at: 0,
    })
}

#[tauri::command]
pub fn podcast_download_cancel(window: WebviewWindow, app: AppHandle, id: String) -> Result<(), String> {
    super::require_main_window(&window)?;
    let flag = {
        let mut guard = active().lock().map_err(|_| "download state lock poisoned".to_string())?;
        guard.remove(&id)
    };
    if let Some(flag) = flag {
        flag.store(true, Ordering::Relaxed);
    }
    if let Ok(key) = episode_key(&id) {
        let part = cache_dir(&app)?.join(format!("{key}.part"));
        let _ = std::fs::remove_file(part);
    }
    Ok(())
}

#[tauri::command]
pub fn podcast_download_delete(window: WebviewWindow, app: AppHandle, id: String) -> Result<(), String> {
    require_main_window(&window)?;
    let key = episode_key(&id)?;
    let dir = cache_dir(&app)?;
    let target = dir.join(&key);
    let part = dir.join(format!("{key}.part"));
    if target.exists() {
        std::fs::remove_file(target)
            .map_err(|e| format!("failed to delete cached episode: {e}"))?;
    }
    let _ = std::fs::remove_file(part);
    Ok(())
}

#[tauri::command]
pub fn podcast_download_clear(window: WebviewWindow, app: AppHandle) -> Result<u64, String> {
    require_main_window(&window)?;
    let dir = cache_dir(&app)?;
    let mut freed = 0u64;
    for entry in std::fs::read_dir(&dir)
        .map_err(|e| format!("failed to read podcast cache: {e}"))?
    {
        let entry = entry.map_err(|e| format!("failed to read podcast cache: {e}"))?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            freed = freed.saturating_add(meta.len());
        }
        let _ = std::fs::remove_file(path);
    }
    Ok(freed)
}

#[tauri::command]
pub fn podcast_cache_status(window: WebviewWindow, app: AppHandle) -> Result<PodcastCacheStatus, String> {
    require_main_window(&window)?;
    let dir = cache_dir(&app)?;
    let mut entries = Vec::new();
    let mut total_bytes = 0u64;
    for entry in std::fs::read_dir(&dir)
        .map_err(|e| format!("failed to read podcast cache: {e}"))?
    {
        let entry = entry.map_err(|e| format!("failed to read podcast cache: {e}"))?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.ends_with(".part") {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let size = meta.len();
        total_bytes = total_bytes.saturating_add(size);
        entries.push(PodcastCacheEntry {
            key: name.to_string(),
            size,
            modified_at: modified_at(&path),
        });
    }
    entries.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    Ok(PodcastCacheStatus {
        entries,
        total_bytes,
    })
}

/// Absolute local path of a cached episode, if present. The TypeScript bridge
/// turns this into `file://` on Android or `convertFileSrc()` on desktop.
#[tauri::command]
pub fn podcast_local_url(window: WebviewWindow, app: AppHandle, id: String) -> Result<Option<String>, String> {
    require_main_window(&window)?;
    let target = file_for_id(&app, &id)?;
    if target.is_file() {
        let path = target
            .to_str()
            .ok_or_else(|| "non-UTF8 cache path".to_string())?
            .to_string();
        Ok(Some(path))
    } else {
        Ok(None)
    }
}
