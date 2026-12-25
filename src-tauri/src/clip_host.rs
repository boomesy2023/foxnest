//! Chrome Native Messaging host for Foxnest clipping.
//!
//! Chrome launches the main binary with `--foxnest-clip-host` and speaks the
//! Native Messaging protocol over stdin/stdout: each message is a 4-byte
//! little-endian length followed by that many bytes of UTF-8 JSON.
//!
//! This host runs WITHOUT the Tauri runtime (no window, no single-instance).
//! It writes clippings straight into the same SQLite database the main app
//! uses, so clippings land even when the app UI is not running. The main UI
//! picks them up with a lightweight poll.

use std::io::{self, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

use base64::Engine;
use serde::Deserialize;

const MAX_MESSAGE_BYTES: usize = 64 * 1024 * 1024;
const MAX_FILE_BYTES: usize = 50 * 1024 * 1024;
const HOST_NAME: &str = "com.ifox.foxnest";
/// Only the bundled extension may drive the host. Verified against argv[1].
const ALLOWED_ORIGIN: &str = "chrome-extension://jpggjplkpiimnbmejbnconnpnbkcfbih/";

static ID_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Deserialize)]
struct ClipPayload {
    #[serde(default = "default_kind")]
    kind: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default = "default_source")]
    source: String,
    /// base64-encoded attachment (image/pdf/html) without data-uri prefix.
    #[serde(default, rename = "dataBase64")]
    data_base64: String,
    /// File extension for the attachment, e.g. "png" / "pdf" / "html".
    #[serde(default, rename = "fileExt")]
    file_ext: String,
}

fn default_kind() -> String {
    "link".into()
}
fn default_source() -> String {
    "chrome".into()
}

#[derive(Debug, Deserialize)]
struct HostMessage {
    #[serde(default)]
    id: String,
    #[serde(default)]
    payload: Option<ClipPayload>,
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn make_id() -> String {
    let n = ID_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("c_{}_{}", now_millis(), n)
}

fn app_data_dir() -> Result<PathBuf, String> {
    // Portable builds ship a `.portable` marker next to the executable and
    // override Tauri's app directories to `<exe dir>/data`. Chrome launches the
    // native messaging host without our environment, so detect the marker here
    // to keep browser clippings in the same portable data folder.
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join(".portable").is_file() {
                return Ok(dir.join("data"));
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").map_err(|e| format!("HOME missing: {e}"))?;
        Ok(PathBuf::from(home)
            .join("Library/Application Support")
            .join("com.ifox.foxnest"))
    }
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var("APPDATA").map_err(|e| format!("APPDATA missing: {e}"))?;
        Ok(PathBuf::from(appdata).join("com.ifox.foxnest"))
    }
    #[cfg(target_os = "linux")]
    {
        let home = std::env::var("HOME").map_err(|e| format!("HOME missing: {e}"))?;
        Ok(PathBuf::from(home)
            .join(".local/share")
            .join("com.ifox.foxnest"))
    }
}

fn db_path() -> Result<PathBuf, String> {
    Ok(app_data_dir()?.join("foxnest.db"))
}

fn clippings_dir() -> Result<PathBuf, String> {
    Ok(app_data_dir()?.join("clippings"))
}

/// Ensure the clippings table exists (the host may run before the UI opens).
fn ensure_schema(conn: &rusqlite::Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS clippings (
           id TEXT PRIMARY KEY,
           kind TEXT NOT NULL DEFAULT 'link',
           title TEXT NOT NULL,
           url TEXT NOT NULL DEFAULT '',
           summary TEXT NOT NULL DEFAULT '',
           media_path TEXT NOT NULL DEFAULT '',
           mime_type TEXT NOT NULL DEFAULT '',
           tags TEXT NOT NULL DEFAULT '[]',
           source TEXT NOT NULL DEFAULT 'manual',
           created_at INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS idx_clippings_created ON clippings(created_at DESC);",
    )
    .map_err(|e| format!("failed to ensure clippings schema: {e}"))
}

fn mime_for_ext(ext: &str) -> Option<&'static str> {
    match ext.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "pdf" => Some("application/pdf"),
        "html" | "htm" => Some("text/html"),
        _ => None,
    }
}

fn validate_magic(ext: &str, bytes: &[u8]) -> Result<(), String> {
    let ok = match ext.to_ascii_lowercase().as_str() {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" | "jpeg" => bytes.starts_with(&[0xFF, 0xD8, 0xFF]),
        "pdf" => bytes.starts_with(b"%PDF-"),
        "html" | "htm" => {
            let head = &bytes[..bytes.len().min(256)];
            let text = String::from_utf8_lossy(head).to_ascii_lowercase();
            text.contains("<!doctype html") || text.contains("<html")
        }
        _ => false,
    };
    if ok {
        Ok(())
    } else {
        Err(format!("附件内容与扩展名 {ext} 不匹配"))
    }
}

fn sanitize_ext(ext: &str) -> String {
    ext.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect::<String>()
        .to_ascii_lowercase()
}

fn write_attachment(ext: &str, base64_data: &str) -> Result<(String, String), String> {
    let ext = sanitize_ext(ext);
    let mime = mime_for_ext(&ext).ok_or_else(|| format!("不支持的附件类型：{ext}"))?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data)
        .map_err(|e| format!("附件解码失败：{e}"))?;
    if bytes.is_empty() || bytes.len() > MAX_FILE_BYTES {
        return Err(format!("附件大小超出限制（最大 {} MB）", MAX_FILE_BYTES / 1024 / 1024));
    }
    validate_magic(&ext, &bytes)?;

    let dir = clippings_dir()?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建剪藏目录：{e}"))?;
    let file_name = format!("{}.{}", make_id(), ext);
    let path = dir.join(&file_name);
    std::fs::write(&path, &bytes).map_err(|e| format!("无法保存附件：{e}"))?;
    Ok((path.to_string_lossy().to_string(), mime.to_string()))
}

fn insert_clipping(payload: &ClipPayload) -> Result<String, String> {
    let path = db_path()?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("无法创建数据目录：{e}"))?;
    }
    let conn = rusqlite::Connection::open(&path)
        .map_err(|e| format!("无法打开数据库：{e}"))?;
    // Wait for the main app if it holds a short write lock.
    let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
    ensure_schema(&conn)?;

    let id = make_id();
    let (media_path, mime_type) = if payload.data_base64.is_empty() {
        (String::new(), String::new())
    } else {
        write_attachment(&payload.file_ext, &payload.data_base64)?
    };
    let tags = serde_json::to_string(&payload.tags).unwrap_or_else(|_| "[]".into());
    let kind = match payload.kind.as_str() {
        "link" | "note" | "image" | "pdf" | "html" | "video" => payload.kind.clone(),
        _ => "link".into(),
    };

    conn.execute(
        "INSERT INTO clippings
           (id, kind, title, url, summary, media_path, mime_type, tags, source, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        rusqlite::params![
            id,
            kind,
            payload.title,
            payload.url,
            payload.summary,
            media_path,
            mime_type,
            tags,
            payload.source,
            now_millis(),
        ],
    )
    .map_err(|e| format!("写入剪藏失败：{e}"))?;
    Ok(id)
}

fn read_message(stdin: &mut impl Read) -> Result<Option<Vec<u8>>, String> {
    let mut len_buf = [0u8; 4];
    let mut read = 0usize;
    while read < 4 {
        match stdin.read(&mut len_buf[read..]) {
            Ok(0) => {
                if read == 0 {
                    return Ok(None); // clean EOF between messages
                }
                return Err("native message header truncated".into());
            }
            Ok(n) => read += n,
            Err(e) => return Err(format!("failed to read native message header: {e}")),
        }
    }
    let len = u32::from_le_bytes(len_buf) as usize;
    if len == 0 || len > MAX_MESSAGE_BYTES {
        return Err(format!("native message length out of range: {len}"));
    }
    let mut buf = vec![0u8; len];
    let mut read = 0usize;
    while read < len {
        match stdin.read(&mut buf[read..]) {
            Ok(0) => return Err("native message body truncated".into()),
            Ok(n) => read += n,
            Err(e) => return Err(format!("failed to read native message body: {e}")),
        }
    }
    Ok(Some(buf))
}

fn write_message(stdout: &mut impl Write, value: &serde_json::Value) -> Result<(), String> {
    let body = serde_json::to_vec(value).map_err(|e| format!("failed to encode reply: {e}"))?;
    if body.len() > MAX_MESSAGE_BYTES {
        return Err("reply too large".into());
    }
    let len = (body.len() as u32).to_le_bytes();
    stdout.write_all(&len).map_err(|e| e.to_string())?;
    stdout.write_all(&body).map_err(|e| e.to_string())?;
    stdout.flush().map_err(|e| e.to_string())
}

fn reply(id: &str, ok: bool, error: Option<&str>) -> serde_json::Value {
    let mut map = serde_json::Map::new();
    map.insert("id".into(), serde_json::Value::String(id.to_string()));
    map.insert("ok".into(), serde_json::Value::Bool(ok));
    if let Some(message) = error {
        map.insert("error".into(), serde_json::Value::String(message.to_string()));
    }
    serde_json::Value::Object(map)
}

/// Entry point invoked from main() when `--foxnest-clip-host` is present.
/// Runs until stdin closes; never returns control to the Tauri runtime.
pub fn run() {
    let origin = std::env::args().nth(1).unwrap_or_default();
    if origin != ALLOWED_ORIGIN {
        eprintln!("foxnest clip-host: rejected origin {origin:?}, expected {ALLOWED_ORIGIN:?}");
        std::process::exit(1);
    }

    let stdin = io::stdin();
    let mut stdin = stdin.lock();
    let stdout = io::stdout();
    let mut stdout = stdout.lock();

    loop {
        let message = match read_message(&mut stdin) {
            Ok(Some(bytes)) => bytes,
            Ok(None) => break,
            Err(e) => {
                eprintln!("foxnest clip-host: {e}");
                break;
            }
        };

        let parsed: HostMessage = match serde_json::from_slice(&message) {
            Ok(parsed) => parsed,
            Err(e) => {
                eprintln!("foxnest clip-host: invalid message: {e}");
                let _ = write_message(&mut stdout, &reply("", false, Some("invalid message")));
                continue;
            }
        };

        let result = match parsed.payload {
            Some(payload) if payload.kind == "ping" => Ok("ping".into()),
            Some(payload) => insert_clipping(&payload),
            None => Err("missing clip payload".into()),
        };
        let response = match result {
            Ok(id) => {
                let mut ok_reply = reply(&parsed.id, true, None);
                if let Some(map) = ok_reply.as_object_mut() {
                    map.insert("clippingId".into(), serde_json::Value::String(id));
                }
                ok_reply
            }
            Err(e) => {
                eprintln!("foxnest clip-host: {e}");
                reply(&parsed.id, false, Some(&e))
            }
        };

        if let Err(e) = write_message(&mut stdout, &response) {
            eprintln!("foxnest clip-host: failed to write reply: {e}");
            break;
        }
    }
}

/// Name Chrome expects in the native messaging manifest.
pub fn host_name() -> &'static str {
    HOST_NAME
}
