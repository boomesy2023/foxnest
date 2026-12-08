//! Local HTTP bridge used by the Foxnest Chrome extension.
//!
//! The server binds to 127.0.0.1 only. Every request must carry a token that
//! is generated on first launch and shown in Foxnest's settings, and the Host
//! header must match the loopback address. Accepted clips are emitted to the
//! webview, which writes them through the normal repository layer.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

const BRIDGE_PORT: u16 = 27831;
const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_JSON_BODY: usize = 64 * 1024;
const MAX_PDF_BYTES: usize = 50 * 1024 * 1024;
const MAX_HTML_BYTES: usize = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeStatus {
    enabled: bool,
    port: u16,
    token: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BridgeClip {
    kind: String,
    title: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default = "default_source")]
    source: String,
}

fn default_source() -> String {
    "chrome".to_string()
}

struct BridgeState {
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

static BRIDGE_STATE: OnceLock<Mutex<Option<BridgeState>>> = OnceLock::new();
static ID_COUNTER: AtomicU64 = AtomicU64::new(0);

fn bridge_state() -> &'static Mutex<Option<BridgeState>> {
    BRIDGE_STATE.get_or_init(|| Mutex::new(None))
}

fn token_path(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("clip-bridge-token.txt")
}

/// 256-bit token from the OS CSPRNG. The previous DefaultHasher-based value
/// was derived from a timestamp and PID and could be predicted by a local page.
fn random_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes)
        .map_err(|e| format!("failed to generate bridge token: {e}"))?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn load_or_create_token(app: &AppHandle) -> Result<String, String> {
    let path = token_path(app);
    // v2 marks a CSPRNG token. Old unprefixed files were generated from a
    // timestamp + PID hash, so they are rotated on first launch after upgrade.
    const TOKEN_PREFIX: &str = "v2:";
    if let Ok(text) = std::fs::read_to_string(&path) {
        if let Some(value) = text.trim().strip_prefix(TOKEN_PREFIX) {
            if value.len() >= 32 && value.chars().all(|c| c.is_ascii_hexdigit()) {
                return Ok(value.to_string());
            }
        }
    }
    let token = random_token()?;
    let stored = format!("{TOKEN_PREFIX}{token}");
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("failed to create app data directory: {e}"))?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&path)
            .map_err(|e| format!("failed to create bridge token: {e}"))?;
        file.write_all(stored.as_bytes())
            .map_err(|e| format!("failed to save bridge token: {e}"))?;
    }
    #[cfg(not(unix))]
    {
        std::fs::write(&path, stored.as_bytes())
            .map_err(|e| format!("failed to save bridge token: {e}"))?;
    }
    Ok(token)
}

fn secure_eq(left: &str, right: &str) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let mut diff = 0u8;
    for (a, b) in left.bytes().zip(right.bytes()) {
        diff |= a ^ b;
    }
    diff == 0
}

fn allowed_host(headers: &HashMap<String, String>) -> bool {
    let Some(host) = headers.get("host") else {
        return false;
    };
    let host = host.trim().to_ascii_lowercase();
    host == format!("127.0.0.1:{BRIDGE_PORT}")
        || host == format!("localhost:{BRIDGE_PORT}")
        || host == format!("[::1]:{BRIDGE_PORT}")
}

/// Only echo CORS headers to the extension (or a deliberate local test page).
/// A wildcard origin let any website read bridge responses once it guessed a
/// token, and allowed cross-origin preflight from arbitrary sites.
fn allowed_origin(headers: &HashMap<String, String>) -> Option<String> {
    let origin = headers.get("origin")?.trim();
    if origin.is_empty() || origin.chars().any(|c| c.is_control()) {
        return None;
    }
    let lower = origin.to_ascii_lowercase();
    let allowed = lower.starts_with("chrome-extension://")
        || lower == "http://127.0.0.1"
        || lower.starts_with("http://127.0.0.1:")
        || lower == "http://localhost"
        || lower.starts_with("http://localhost:");
    allowed.then(|| origin.to_string())
}

fn read_head(stream: &mut TcpStream) -> Result<(String, HashMap<String, String>, Vec<u8>), String> {
    let mut buffer = Vec::with_capacity(2048);
    let mut chunk = [0u8; 1024];
    let header_end = loop {
        let read = stream.read(&mut chunk).map_err(|e| e.to_string())?;
        if read == 0 {
            return Err("empty request".into());
        }
        buffer.extend_from_slice(&chunk[..read]);
        if let Some(pos) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos + 4;
        }
        if buffer.len() > MAX_HEADER_BYTES {
            return Err("request headers too large".into());
        }
    };

    let head = String::from_utf8_lossy(&buffer[..header_end]).to_string();
    let mut lines = head.split("\r\n");
    let request_line = lines.next().unwrap_or_default().trim().to_string();
    let mut headers = HashMap::new();
    for line in lines {
        if let Some((key, value)) = line.split_once(':') {
            headers.insert(key.trim().to_ascii_lowercase(), value.trim().to_string());
        }
    }
    Ok((request_line, headers, buffer[header_end..].to_vec()))
}

fn read_body(
    stream: &mut TcpStream,
    headers: &HashMap<String, String>,
    initial: Vec<u8>,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    let content_length = headers
        .get("content-length")
        .and_then(|value| value.parse::<usize>().ok())
        .ok_or_else(|| "missing or invalid content length".to_string())?;
    if content_length > max_bytes {
        return Err(format!("request body exceeds {max_bytes} bytes"));
    }
    let mut body = initial;
    let mut chunk = [0u8; 8192];
    while body.len() < content_length {
        let read = stream.read(&mut chunk).map_err(|e| e.to_string())?;
        if read == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..read]);
    }
    body.truncate(content_length);
    Ok(body)
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            let hex = &value[index + 1..index + 3];
            if let Ok(byte) = u8::from_str_radix(hex, 16) {
                decoded.push(byte);
                index += 3;
                continue;
            }
        }
        decoded.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&decoded).to_string()
}

fn request_path(request_line: &str) -> &str {
    request_line
        .split_whitespace()
        .nth(1)
        .unwrap_or("")
        .split('?')
        .next()
        .unwrap_or("")
}

fn query_params(request_line: &str) -> HashMap<String, String> {
    let mut params = HashMap::new();
    let Some((_, query)) = request_line.split_whitespace().nth(1).unwrap_or("").split_once('?') else {
        return params;
    };
    for pair in query.split('&') {
        if let Some((key, value)) = pair.split_once('=') {
            params.insert(percent_decode(key), percent_decode(value));
        }
    }
    params
}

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

fn save_pdf(app: &AppHandle, id: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let path = clipping_dir(app)?.join(format!("{id}.pdf"));
    std::fs::write(&path, bytes).map_err(|e| format!("failed to save PDF clipping: {e}"))?;
    Ok(path)
}

fn save_html(app: &AppHandle, id: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let path = clipping_dir(app)?.join(format!("{id}.html"));
    std::fs::write(&path, bytes).map_err(|e| format!("failed to save HTML clipping: {e}"))?;
    Ok(path)
}

fn save_image(app: &AppHandle, id: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let path = clipping_dir(app)?.join(format!("{id}.png"));
    std::fs::write(&path, bytes).map_err(|e| format!("failed to save screenshot clipping: {e}"))?;
    Ok(path)
}

fn write_response(
    headers: &HashMap<String, String>,
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    body: &str,
) {
    let cors = match allowed_origin(headers) {
        Some(origin) => format!(
            "Access-Control-Allow-Origin: {origin}\r\n\
             Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
             Access-Control-Allow-Headers: content-type, x-foxnest-token\r\n\
             Access-Control-Allow-Private-Network: true\r\n\
             Access-Control-Max-Age: 86400\r\n"
        ),
        None => String::new(),
    };
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: application/json; charset=utf-8\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-store\r\n\
         Connection: close\r\n\
         Vary: Origin\r\n\
         {cors}\r\n\
         {body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

fn validate_clip(clip: &BridgeClip) -> Result<(), String> {
    if !matches!(clip.kind.as_str(), "link" | "image" | "video" | "note") {
        return Err("invalid clip kind".into());
    }
    if clip.title.is_empty() || clip.title.chars().count() > 300 {
        return Err("invalid clip title".into());
    }
    if clip.summary.chars().count() > 4000 {
        return Err("clip summary is too long".into());
    }
    if !clip.url.is_empty()
        && !clip.url.starts_with("http://")
        && !clip.url.starts_with("https://")
    {
        return Err("clip URL must be http or https".into());
    }
    if clip.tags.len() > 12 || clip.tags.iter().any(|tag| tag.chars().count() > 40) {
        return Err("invalid clip tags".into());
    }
    Ok(())
}

fn handle_client(mut stream: TcpStream, app: &AppHandle, token: &str) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let (request_line, headers, initial_body) = match read_head(&mut stream) {
        Ok(value) => value,
        Err(error) => {
            let payload = serde_json::json!({ "error": error }).to_string();
            write_response(&HashMap::new(), &mut stream, 400, "Bad Request", &payload);
            return;
        }
    };
    let path = request_path(&request_line).to_string();

    if request_line.starts_with("OPTIONS ") {
        if allowed_origin(&headers).is_none() {
            write_response(&headers, &mut stream, 403, "Forbidden", r#"{"error":"invalid origin"}"#);
        } else {
            write_response(&headers, &mut stream, 204, "No Content", "");
        }
        return;
    }
    if !allowed_host(&headers) {
        write_response(&headers, &mut stream, 403, "Forbidden", r#"{"error":"invalid host"}"#);
        return;
    }
    if !secure_eq(headers.get("x-foxnest-token").map(String::as_str).unwrap_or(""), token) {
        write_response(&headers, &mut stream, 401, "Unauthorized", r#"{"error":"invalid token"}"#);
        return;
    }

    if request_line.starts_with("GET /health ") && path == "/health" {
        write_response(&headers, &mut stream, 200, "OK", r#"{"ok":true}"#);
        return;
    }

    if request_line.starts_with("POST ") && path == "/clip-html" {
        let body = match read_body(&mut stream, &headers, initial_body, MAX_HTML_BYTES) {
            Ok(body) => body,
            Err(error) => {
                let payload = serde_json::json!({ "error": error }).to_string();
                write_response(&headers, &mut stream, 400, "Bad Request", &payload);
                return;
            }
        };
        let head = String::from_utf8_lossy(&body[..body.len().min(256)]).to_ascii_lowercase();
        if !head.contains("<!doctype html") && !head.contains("<html") {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"invalid html"}"#);
            return;
        }
        let params = query_params(&request_line);
        let title = params
            .get("title")
            .map(String::as_str)
            .unwrap_or("网页正文快照")
            .trim();
        if title.is_empty() || title.chars().count() > 300 {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"invalid html title"}"#);
            return;
        }
        let url = params.get("url").map(String::as_str).unwrap_or("").trim();
        if !url.is_empty() && !url.starts_with("http://") && !url.starts_with("https://") {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"invalid page URL"}"#);
            return;
        }
        let summary = params.get("summary").map(String::as_str).unwrap_or("").trim();
        if summary.chars().count() > 4000 {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"html summary is too long"}"#);
            return;
        }
        let tags: Vec<String> = params
            .get("tags")
            .map(|value| {
                value.split(',')
                    .map(str::trim)
                    .filter(|tag| !tag.is_empty())
                    .take(12)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let source = params
            .get("source")
            .map(String::as_str)
            .unwrap_or("chrome")
            .trim()
            .to_string();
        let id = format!("html-{}-{}", super::now_secs(), ID_COUNTER.fetch_add(1, Ordering::Relaxed));
        let media_path = match save_html(app, &id, &body) {
            Ok(path) => path.to_string_lossy().to_string(),
            Err(error) => {
                let payload = serde_json::json!({ "error": error }).to_string();
                write_response(&headers, &mut stream, 500, "Internal Server Error", &payload);
                return;
            }
        };
        let event = serde_json::json!({
            "id": id,
            "kind": "html",
            "title": title,
            "url": url,
            "summary": summary,
            "tags": tags,
            "source": source,
            "mediaPath": media_path,
            "mimeType": "text/html",
        });
        if let Err(error) = app.emit("clip-bridge-item", event) {
            let payload = serde_json::json!({ "error": error.to_string() }).to_string();
            write_response(&headers, &mut stream, 500, "Internal Server Error", &payload);
            return;
        }
        write_response(&headers, &mut stream, 200, "OK", r#"{"ok":true}"#);
        return;
    }

    if request_line.starts_with("POST ") && path == "/clip-image" {
        let body = match read_body(&mut stream, &headers, initial_body, MAX_IMAGE_BYTES) {
            Ok(body) => body,
            Err(error) => {
                let payload = serde_json::json!({ "error": error }).to_string();
                write_response(&headers, &mut stream, 400, "Bad Request", &payload);
                return;
            }
        };
        let png_magic = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        if body.len() < png_magic.len() || !body.starts_with(&png_magic) {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"invalid png"}"#);
            return;
        }
        let params = query_params(&request_line);
        let title = params
            .get("title")
            .map(String::as_str)
            .unwrap_or("网页截图")
            .trim();
        if title.is_empty() || title.chars().count() > 300 {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"invalid screenshot title"}"#);
            return;
        }
        let url = params.get("url").map(String::as_str).unwrap_or("").trim();
        if !url.is_empty() && !url.starts_with("http://") && !url.starts_with("https://") {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"invalid page URL"}"#);
            return;
        }
        let summary = params.get("summary").map(String::as_str).unwrap_or("").trim();
        if summary.chars().count() > 4000 {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"screenshot summary is too long"}"#);
            return;
        }
        let tags: Vec<String> = params
            .get("tags")
            .map(|value| {
                value
                    .split(',')
                    .map(str::trim)
                    .filter(|tag| !tag.is_empty())
                    .take(12)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let source = params
            .get("source")
            .map(String::as_str)
            .unwrap_or("chrome")
            .trim()
            .to_string();
        let id = format!("img-{}-{}", super::now_secs(), ID_COUNTER.fetch_add(1, Ordering::Relaxed));
        let media_path = match save_image(app, &id, &body) {
            Ok(path) => path.to_string_lossy().to_string(),
            Err(error) => {
                let payload = serde_json::json!({ "error": error }).to_string();
                write_response(&headers, &mut stream, 500, "Internal Server Error", &payload);
                return;
            }
        };
        let event = serde_json::json!({
            "id": id,
            "kind": "image",
            "title": title,
            "url": url,
            "summary": summary,
            "tags": tags,
            "source": source,
            "mediaPath": media_path,
            "mimeType": "image/png",
        });
        if let Err(error) = app.emit("clip-bridge-item", event) {
            let payload = serde_json::json!({ "error": error.to_string() }).to_string();
            write_response(&headers, &mut stream, 500, "Internal Server Error", &payload);
            return;
        }
        write_response(&headers, &mut stream, 200, "OK", r#"{"ok":true}"#);
        return;
    }

    if request_line.starts_with("POST ") && path == "/clip-pdf" {
        let body = match read_body(&mut stream, &headers, initial_body, MAX_PDF_BYTES) {
            Ok(body) => body,
            Err(error) => {
                let payload = serde_json::json!({ "error": error }).to_string();
                write_response(&headers, &mut stream, 400, "Bad Request", &payload);
                return;
            }
        };
        if body.len() < 8 || !body.starts_with(b"%PDF-") {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"invalid pdf"}"#);
            return;
        }
        let params = query_params(&request_line);
        let title = params
            .get("title")
            .map(String::as_str)
            .unwrap_or("网页 PDF 剪藏")
            .trim();
        if title.is_empty() || title.chars().count() > 300 {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"invalid pdf title"}"#);
            return;
        }
        let url = params.get("url").map(String::as_str).unwrap_or("").trim();
        if !url.is_empty() && !url.starts_with("http://") && !url.starts_with("https://") {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"invalid page URL"}"#);
            return;
        }
        let summary = params.get("summary").map(String::as_str).unwrap_or("").trim();
        if summary.chars().count() > 4000 {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"pdf summary is too long"}"#);
            return;
        }
        let tags: Vec<String> = params
            .get("tags")
            .map(|value| {
                value
                    .split(',')
                    .map(str::trim)
                    .filter(|tag| !tag.is_empty())
                    .take(12)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let source = params
            .get("source")
            .map(String::as_str)
            .unwrap_or("chrome")
            .trim()
            .to_string();
        let id = format!("pdf-{}-{}", super::now_secs(), ID_COUNTER.fetch_add(1, Ordering::Relaxed));
        let media_path = match save_pdf(app, &id, &body) {
            Ok(path) => path.to_string_lossy().to_string(),
            Err(error) => {
                let payload = serde_json::json!({ "error": error }).to_string();
                write_response(&headers, &mut stream, 500, "Internal Server Error", &payload);
                return;
            }
        };
        let event = serde_json::json!({
            "id": id,
            "kind": "pdf",
            "title": title,
            "url": url,
            "summary": summary,
            "tags": tags,
            "source": source,
            "mediaPath": media_path,
            "mimeType": "application/pdf",
        });
        if let Err(error) = app.emit("clip-bridge-item", event) {
            let payload = serde_json::json!({ "error": error.to_string() }).to_string();
            write_response(&headers, &mut stream, 500, "Internal Server Error", &payload);
            return;
        }
        write_response(&headers, &mut stream, 200, "OK", r#"{"ok":true}"#);
        return;
    }

    if !request_line.starts_with("POST ") || path != "/clip" {
        write_response(&headers, &mut stream, 404, "Not Found", r#"{"error":"not found"}"#);
        return;
    }
    let body = match read_body(&mut stream, &headers, initial_body, MAX_JSON_BODY) {
        Ok(body) => body,
        Err(error) => {
            let payload = serde_json::json!({ "error": error }).to_string();
            write_response(&headers, &mut stream, 400, "Bad Request", &payload);
            return;
        }
    };

    let clip: BridgeClip = match serde_json::from_slice(&body) {
        Ok(clip) => clip,
        Err(_) => {
            write_response(&headers, &mut stream, 400, "Bad Request", r#"{"error":"invalid json"}"#);
            return;
        }
    };
    if let Err(error) = validate_clip(&clip) {
        let payload = serde_json::json!({ "error": error }).to_string();
        write_response(&headers, &mut stream, 400, "Bad Request", &payload);
        return;
    }

    let event = serde_json::json!({
        "id": format!("clip-{}-{}", super::now_secs(), ID_COUNTER.fetch_add(1, Ordering::Relaxed)),
        "kind": clip.kind,
        "title": clip.title,
        "url": clip.url,
        "summary": clip.summary,
        "tags": clip.tags,
        "source": clip.source,
    });
    if let Err(error) = app.emit("clip-bridge-item", event) {
        let payload = serde_json::json!({ "error": error.to_string() }).to_string();
        write_response(&headers, &mut stream, 500, "Internal Server Error", &payload);
        return;
    }
    write_response(&headers, &mut stream, 200, "OK", r#"{"ok":true}"#);
}

fn require_desktop() -> Result<(), String> {
    if cfg!(target_os = "android") || cfg!(target_os = "ios") {
        return Err("当前平台不支持浏览器剪藏桥接".into());
    }
    Ok(())
}

#[tauri::command]
pub fn get_clip_bridge_status(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<BridgeStatus, String> {
    super::require_main_window(&window)?;
    let enabled = bridge_state().lock().unwrap().is_some();
    Ok(BridgeStatus {
        enabled,
        port: BRIDGE_PORT,
        token: load_or_create_token(&app)?,
    })
}

#[tauri::command]
pub fn start_clip_bridge(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<BridgeStatus, String> {
    super::require_main_window(&window)?;
    require_desktop()?;

    let token = load_or_create_token(&app)?;
    {
        let guard = bridge_state().lock().unwrap();
        if guard.is_some() {
            return Ok(BridgeStatus {
                enabled: true,
                port: BRIDGE_PORT,
                token,
            });
        }
    }

    let listener = TcpListener::bind(("127.0.0.1", BRIDGE_PORT))
        .map_err(|e| format!("无法启动本地桥接端口 {BRIDGE_PORT}：{e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("failed to configure bridge socket: {e}"))?;

    let stop = Arc::new(AtomicBool::new(false));
    let thread_stop = stop.clone();
    let thread_app = app.clone();
    let thread_token = token.clone();
    let handle = thread::spawn(move || {
        while !thread_stop.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((stream, _)) => handle_client(stream, &thread_app, &thread_token),
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(120));
                }
                Err(_) => break,
            }
        }
    });

    *bridge_state().lock().unwrap() = Some(BridgeState {
        stop,
        handle: Some(handle),
    });
    Ok(BridgeStatus {
        enabled: true,
        port: BRIDGE_PORT,
        token,
    })
}

#[tauri::command]
pub fn delete_clipping_file(
    window: WebviewWindow,
    app: AppHandle,
    path: String,
) -> Result<(), String> {
    super::require_main_window(&window)?;
    let dir = clipping_dir(&app)?;
    let target = PathBuf::from(&path);
    if !target.starts_with(&dir) {
        return Err("refusing to delete a file outside the clipping directory".into());
    }
    if target.is_file() {
        std::fs::remove_file(&target)
            .map_err(|e| format!("failed to delete clipping file: {e}"))?;
    }
    Ok(())
}

/// Open a local clipping file with the system default application.
///
/// Uses the OS shell directly instead of the `opener` plugin so it is not
/// subject to that plugin's ACL. The path is constrained to the clipping
/// directory to avoid exposing arbitrary file opening to the webview.
#[tauri::command]
pub fn open_clipping_file(
    window: WebviewWindow,
    app: AppHandle,
    path: String,
) -> Result<(), String> {
    super::require_main_window(&window)?;
    let dir = clipping_dir(&app)?;
    let target = PathBuf::from(&path);
    if !target.starts_with(&dir) {
        return Err("拒绝打开剪藏目录之外的文件".into());
    }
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

#[tauri::command]
pub fn stop_clip_bridge(window: WebviewWindow) -> Result<BridgeStatus, String> {
    super::require_main_window(&window)?;
    if let Some(mut state) = bridge_state().lock().unwrap().take() {
        state.stop.store(true, Ordering::Relaxed);
        if let Some(handle) = state.handle.take() {
            let _ = handle.join();
        }
    }
    Ok(BridgeStatus {
        enabled: false,
        port: BRIDGE_PORT,
        token: String::new(),
    })
}
