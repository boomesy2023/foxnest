use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

mod android_updates;
mod clipping_files;
mod image_fetch;
mod podcast_downloads;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod clip_host;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod native_host_install;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Debug, Serialize)]
pub struct FetchResult {
    pub body: String,
    pub status: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct VerifiedFeed {
    body: String,
    fetched_at: u64,
}

/// Feeds whose content was captured from an in-app browser after the user
/// completed an anti-bot challenge (e.g. Cloudflare). Persisted on disk so a
/// restart does not force verification again.
static VERIFIED_CACHE: OnceLock<Mutex<HashMap<String, VerifiedFeed>>> = OnceLock::new();
static VERIFIED_PATH: OnceLock<PathBuf> = OnceLock::new();
/// The exact feed URL the main window asked to verify. The verification WebView
/// may only hand back content for this URL, and the request is consumed once.
static PENDING_VERIFICATION: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn pending_verification() -> &'static Mutex<Option<String>> {
    PENDING_VERIFICATION.get_or_init(|| Mutex::new(None))
}

const VERIFIED_TTL_SECS: u64 = 12 * 60 * 60;
/// Cap on a single `fetch_url` response (8 MiB). XML/RSS and article HTML are
/// far smaller; without a cap a hostile endpoint can exhaust the process heap.
const MAX_FETCH_BYTES: usize = 8 * 1024 * 1024;
/// Cap on a single `post_json` response (4 MiB). Translation/summary payloads
/// are a few KB at most; streaming enforcement prevents a hostile or broken
/// endpoint from exhausting the process heap.
const MAX_POST_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
const MAX_POST_HEADERS: usize = 16;
const MAX_POST_HEADER_KEY_LEN: usize = 128;
const MAX_POST_HEADER_VALUE_LEN: usize = 8192;
const CREDENTIAL_SERVICE: &str = "com.ifox.foxnest.feed-tokens";
const TRANSLATION_CREDENTIAL_SERVICE: &str = "com.ifox.foxnest.translation";
const TRANSLATION_CREDENTIAL_USER: &str = "api-key";
const ACCOUNT_CREDENTIAL_SERVICE: &str = "com.ifox.foxnest.account";

// Desktop: OS keychain. Android has no keyring backend, so credentials live in
// a file inside the app's private data directory, which other apps cannot read.
#[cfg(not(target_os = "android"))]
mod credentials {
    use super::{AppHandle, KeyringError};
    use keyring::Entry;

    fn entry(service: &str, user: &str) -> Result<Entry, String> {
        Entry::new(service, user).map_err(|error| format!("failed to access system keychain: {error}"))
    }

    pub fn get(_app: &AppHandle, service: &str, user: &str) -> Result<Option<String>, String> {
        match entry(service, user)?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(KeyringError::NoEntry) => Ok(None),
            Err(error) => Err(format!("failed to read system keychain entry: {error}")),
        }
    }

    pub fn set(_app: &AppHandle, service: &str, user: &str, secret: &str) -> Result<(), String> {
        entry(service, user)?
            .set_password(secret)
            .map_err(|error| format!("failed to save system keychain entry: {error}"))
    }

    pub fn delete(_app: &AppHandle, service: &str, user: &str) -> Result<(), String> {
        match entry(service, user)?.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(error) => Err(format!("failed to delete system keychain entry: {error}")),
        }
    }
}

#[cfg(not(target_os = "android"))]
use keyring::Error as KeyringError;

#[cfg(target_os = "android")]
mod credentials {
    use super::AppHandle;
    use std::collections::HashMap;
    use std::path::PathBuf;
    use std::sync::{Mutex, OnceLock};
    use tauri::Manager;

    static STORE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    static STORE_PATH: OnceLock<PathBuf> = OnceLock::new();

    fn key(service: &str, user: &str) -> String {
        format!("{service}\u{0}{user}")
    }

    fn load(path: &PathBuf) -> HashMap<String, String> {
        std::fs::read_to_string(path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    fn store(app: &AppHandle) -> &'static Mutex<HashMap<String, String>> {
        let path = STORE_PATH.get_or_init(|| {
            app.path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir())
                .join("credentials.json")
        });
        STORE.get_or_init(|| Mutex::new(load(path)))
    }

    fn persist(path: &PathBuf, map: &HashMap<String, String>) -> Result<(), String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("failed to create data directory: {e}"))?;
        }
        let text = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
        std::fs::write(path, text).map_err(|e| format!("failed to write credentials: {e}"))
    }

    pub fn get(app: &AppHandle, service: &str, user: &str) -> Result<Option<String>, String> {
        let map = store(app).lock().unwrap();
        Ok(map.get(&key(service, user)).cloned())
    }

    pub fn set(app: &AppHandle, service: &str, user: &str, secret: &str) -> Result<(), String> {
        let mut map = store(app).lock().unwrap();
        map.insert(key(service, user), secret.to_string());
        persist(STORE_PATH.get().unwrap(), &map)
    }

    pub fn delete(app: &AppHandle, service: &str, user: &str) -> Result<(), String> {
        let mut map = store(app).lock().unwrap();
        map.remove(&key(service, user));
        persist(STORE_PATH.get().unwrap(), &map)
    }
}

fn require_main_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("credential access is only available in the main window".into());
    }
    Ok(())
}

fn valid_feed_id(feed_id: &str) -> Result<(), String> {
    if feed_id.is_empty() || feed_id.len() > 256 {
        return Err("invalid feed id".into());
    }
    Ok(())
}

#[tauri::command]
fn save_feed_token(window: WebviewWindow, app: AppHandle, feed_id: String, token: String) -> Result<(), String> {
    require_main_window(&window)?;
    valid_feed_id(&feed_id)?;
    if token.is_empty() {
        return credentials::delete(&app, CREDENTIAL_SERVICE, &feed_id);
    }
    credentials::set(&app, CREDENTIAL_SERVICE, &feed_id, &token)
}

#[tauri::command]
fn get_feed_token(window: WebviewWindow, app: AppHandle, feed_id: String) -> Result<Option<String>, String> {
    require_main_window(&window)?;
    valid_feed_id(&feed_id)?;
    credentials::get(&app, CREDENTIAL_SERVICE, &feed_id)
}

#[tauri::command]
fn delete_feed_token(window: WebviewWindow, app: AppHandle, feed_id: String) -> Result<(), String> {
    require_main_window(&window)?;
    valid_feed_id(&feed_id)?;
    credentials::delete(&app, CREDENTIAL_SERVICE, &feed_id)
}

#[tauri::command]
fn save_translation_api_key(window: WebviewWindow, app: AppHandle, key: String) -> Result<(), String> {
    require_main_window(&window)?;
    let key = key.trim();
    if key.is_empty() {
        return credentials::delete(&app, TRANSLATION_CREDENTIAL_SERVICE, TRANSLATION_CREDENTIAL_USER);
    }
    credentials::set(&app, TRANSLATION_CREDENTIAL_SERVICE, TRANSLATION_CREDENTIAL_USER, key)
}

#[tauri::command]
fn get_translation_api_key(window: WebviewWindow, app: AppHandle) -> Result<Option<String>, String> {
    require_main_window(&window)?;
    credentials::get(&app, TRANSLATION_CREDENTIAL_SERVICE, TRANSLATION_CREDENTIAL_USER)
}

#[tauri::command]
fn delete_translation_api_key(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    require_main_window(&window)?;
    credentials::delete(&app, TRANSLATION_CREDENTIAL_SERVICE, TRANSLATION_CREDENTIAL_USER)
}

fn valid_account_key(key: &str) -> Result<(), String> {
    if key == "identity" || key == "session" {
        Ok(())
    } else {
        Err("invalid account secret key".into())
    }
}

#[tauri::command]
fn save_account_secret(
    window: WebviewWindow,
    app: AppHandle,
    key: String,
    value: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    valid_account_key(&key)?;
    if value.len() > 64 * 1024 {
        return Err("account secret is too large".into());
    }
    if value.is_empty() {
        credentials::delete(&app, ACCOUNT_CREDENTIAL_SERVICE, &key)
    } else {
        credentials::set(&app, ACCOUNT_CREDENTIAL_SERVICE, &key, &value)
    }
}

#[tauri::command]
fn get_account_secret(
    window: WebviewWindow,
    app: AppHandle,
    key: String,
) -> Result<Option<String>, String> {
    require_main_window(&window)?;
    valid_account_key(&key)?;
    credentials::get(&app, ACCOUNT_CREDENTIAL_SERVICE, &key)
}

#[tauri::command]
fn delete_account_secret(window: WebviewWindow, app: AppHandle, key: String) -> Result<(), String> {
    require_main_window(&window)?;
    valid_account_key(&key)?;
    credentials::delete(&app, ACCOUNT_CREDENTIAL_SERVICE, &key)
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn verified_path(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    dir.join("verified_feeds.json")
}

fn verified_cache(app: &AppHandle) -> &Mutex<HashMap<String, VerifiedFeed>> {
    VERIFIED_CACHE.get_or_init(|| {
        let path = VERIFIED_PATH.get_or_init(|| verified_path(app));
        let loaded = std::fs::read_to_string(path)
            .ok()
            .and_then(|text| serde_json::from_str::<HashMap<String, VerifiedFeed>>(&text).ok())
            .unwrap_or_default();
        Mutex::new(loaded)
    })
}

fn persist_cache(app: &AppHandle) {
    if let Some(cache) = VERIFIED_CACHE.get() {
        let path = verified_path(app);
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(map) = cache.lock() {
            if let Ok(text) = serde_json::to_string_pretty(&*map) {
                let _ = std::fs::write(path, text);
            }
        }
    }
}

/// Reject addresses that would let a feed/article URL reach a non-public
/// service from the app process. Kept separate from `post_json`, whose target
/// is a user-configured translation endpoint.
fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || o[0] == 0
                || (o[0] == 100 && (o[1] & 0xc0) == 64) // 100.64.0.0/10 CGNAT
                || (o[0] == 192 && o[1] == 0 && o[2] == 0) // 192.0.0.0/24
                || (o[0] == 198 && (o[1] & 0xfe) == 18) // 198.18.0.0/15
                || o[0] >= 224
        }
        IpAddr::V6(v6) => {
            let s = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00 // fc00::/7 unique local
                || (s[0] & 0xffc0) == 0xfe80 // fe80::/10 link local
                || v6
                    .to_ipv4()
                    .map(|v4| is_blocked_ip(IpAddr::V4(v4)))
                    .unwrap_or(false)
        }
    }
}

/// Resolve a feed/article URL to one verified public socket address.
///
/// DNS can return several addresses (dual-stack, CGNAT, VPN / private DNS).
/// Rejecting the whole request when *any* address is private breaks every feed
/// on networks that include reserved addresses in their answers. Instead pick
/// one public address and pin the HTTP client to it, so the actual connection
/// cannot be redirected to a private address or rebound by DNS.
fn resolve_public_addr(url: &str) -> Result<SocketAddr, String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "invalid request URL".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("invalid request URL".into());
    }
    let Some(host) = parsed.host_str() else {
        return Err("invalid request URL".into());
    };
    if host.eq_ignore_ascii_case("localhost") || host.to_ascii_lowercase().ends_with(".localhost") {
        return Err("local network addresses are not allowed".into());
    }
    let port = parsed.port_or_known_default().unwrap_or(443);
    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_blocked_ip(ip) {
            return Err("local or private network addresses are not allowed".into());
        }
        return Ok(SocketAddr::new(ip, port));
    }
    let authority = format!("{}:{}", host, port);
    let resolved = authority
        .to_socket_addrs()
        .map_err(|e| format!("failed to resolve request host: {e}"))?;
    resolved
        .into_iter()
        .find(|addr| !is_blocked_ip(addr.ip()))
        .ok_or_else(|| "local or private network addresses are not allowed".to_string())
}

fn validate_fetch_url(url: &str) -> Result<(), String> {
    resolve_public_addr(url).map(|_| ())
}

/// Validate a user-configured translation/AI endpoint for `post_json`.
///
/// Unlike `fetch_url`, these URLs are explicitly supplied by the user and
/// commonly point at a local Ollama instance (`http://127.0.0.1:11434`), so
/// loopback and private addresses are allowed. Cloud metadata endpoints and
/// redirects are still blocked: a misconfigured or coerced endpoint must not
/// be able to read instance credentials, and a public host must not bounce
/// into a metadata address after the initial check.
fn validate_post_url(url: &str) -> Result<(), String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "invalid request URL".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https")
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err("invalid request URL".into());
    }
    let Some(host) = parsed.host_str() else {
        return Err("invalid request URL".into());
    };
    if host.eq_ignore_ascii_case("metadata.google.internal") || host.eq_ignore_ascii_case("metadata") {
        return Err("cloud metadata endpoints are not allowed".into());
    }
    let authority = format!("{}:{}", host, parsed.port_or_known_default().unwrap_or(443));
    let resolved = authority
        .to_socket_addrs()
        .map_err(|e| format!("failed to resolve request host: {e}"))?;
    if resolved.into_iter().any(|addr| match addr.ip() {
        IpAddr::V4(v4) => v4.is_link_local(),
        IpAddr::V6(v6) => (v6.segments()[0] & 0xffc0) == 0xfe80,
    }) {
        return Err("cloud metadata endpoints are not allowed".into());
    }
    Ok(())
}

fn validate_post_headers(headers: &Option<HashMap<String, String>>) -> Result<(), String> {
    let Some(map) = headers else {
        return Ok(());
    };
    if map.len() > MAX_POST_HEADERS {
        return Err("too many request headers".into());
    }
    for (key, value) in map {
        if key.len() > MAX_POST_HEADER_KEY_LEN || value.len() > MAX_POST_HEADER_VALUE_LEN {
            return Err("request header is too large".into());
        }
        if key.contains(['\r', '\n']) || value.contains(['\r', '\n']) {
            return Err("invalid request header".into());
        }
    }
    Ok(())
}

/// Keep the HTTP User-Agent aligned with the packaged version and real repo.
fn user_agent(app: &AppHandle) -> String {
    format!(
        "Foxnest/{} (+https://github.com/boomesy2023/foxnest)",
        app.package_info().version
    )
}

/// Fetch a URL from the Rust side to bypass WebView CORS restrictions.
/// Returns a previously verified feed body when available and still fresh.
#[tauri::command]
async fn fetch_url(
    app: AppHandle,
    url: &str,
    headers: Option<HashMap<String, String>>,
    timeout_secs: Option<u64>,
) -> Result<FetchResult, String> {
    let public_addr = resolve_public_addr(url)?;

    if let Some(entry) = verified_cache(&app).lock().unwrap().get(url) {
        if now_secs().saturating_sub(entry.fetched_at) < VERIFIED_TTL_SECS {
            if entry.body.len() > MAX_FETCH_BYTES {
                return Err(format!("cached feed body exceeds {MAX_FETCH_BYTES} bytes"));
            }
            return Ok(FetchResult {
                body: entry.body.clone(),
                status: 200,
            });
        }
    }

    let mut builder = reqwest::Client::builder()
        .user_agent(user_agent(&app))
        .timeout(std::time::Duration::from_secs(timeout_secs.unwrap_or(20)));
    if let Some(host) = reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_owned)) {
        if host.parse::<IpAddr>().is_err() {
            builder = builder.resolve(&host, public_addr);
        }
    }
    let client = builder
        .build()
        .map_err(|e| format!("failed to build http client: {e}"))?;

    let mut request = client.get(url);
    if let Some(map) = headers {
        for (key, value) in map {
            request = request.header(&key, value);
        }
    }

    let mut response = request
        .send()
        .await
        .map_err(|e| format!("request failed: {e}"))?;
    let status = response.status().as_u16();
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("failed to read response body: {e}"))?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_FETCH_BYTES {
            return Err(format!("response body exceeds {MAX_FETCH_BYTES} bytes"));
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = String::from_utf8_lossy(&bytes).into_owned();

    // Some sites (e.g. 36kr with Volcengine WAF) answer HTTP 200 with a pure
    // JavaScript proof-of-work challenge. A plain HTTP client cannot solve it,
    // but the embedded WebView can execute the challenge and reload on its own.
    if is_js_challenge_html(&body) {
        if let Ok(result) = fetch_via_webview(&app, url, timeout_secs.unwrap_or(20)).await {
            if !is_js_challenge_html(&result.body) && !result.body.is_empty() {
                return Ok(result);
            }
        }
    }

    Ok(FetchResult { body, status })
}

const HIDDEN_FETCH_LABEL: &str = "article-fetch";

/// Detect Cloudflare / Volcengine WAF challenge HTML returned with HTTP 200.
fn is_js_challenge_html(body: &str) -> bool {
    let lower = body.to_ascii_lowercase();
    let head = lower.get(..lower.len().min(8192)).unwrap_or(&lower);
    let tail = lower
        .get(lower.len().saturating_sub(4096)..)
        .unwrap_or(&lower);
    const MARKERS: &[&str] = &[
        "__waf_verification_challenge",
        "正在进行安全检测",
        "cf-browser-verification",
        "challenge-platform",
        "turnstile",
        "_cf_chl_opt",
    ];
    MARKERS
        .iter()
        .any(|marker| head.contains(marker) || tail.contains(marker))
}

/// Evaluate JavaScript in the hidden WebView and await its serialized result.
async fn eval_hidden_window(window: &WebviewWindow, js: &str) -> Option<String> {
    let slot = Arc::new(Mutex::new(None::<String>));
    let writer = slot.clone();
    window
        .eval_with_callback(js, move |value| {
            if let Ok(mut guard) = writer.lock() {
                *guard = Some(value);
            }
        })
        .ok()?;
    for _ in 0..30 {
        tokio::time::sleep(Duration::from_millis(80)).await;
        if let Some(value) = slot.lock().unwrap().take() {
            return Some(value);
        }
    }
    None
}

fn parse_eval_json(raw: &str) -> Option<serde_json::Value> {
    let outer: serde_json::Value = serde_json::from_str(raw).ok()?;
    if let Some(inner) = outer.as_str() {
        serde_json::from_str(inner).ok().or(Some(outer))
    } else {
        Some(outer)
    }
}

/// Load a JS-challenge URL in a hidden in-app WebView and return the rendered
/// document HTML once the challenge clears. The window is always destroyed.
async fn fetch_via_webview(
    app: &AppHandle,
    url: &str,
    timeout_secs: u64,
) -> Result<FetchResult, String> {
    if cfg!(target_os = "android") || cfg!(target_os = "ios") {
        return Err("hidden webview is desktop-only".into());
    }
    let parsed = reqwest::Url::parse(url).map_err(|e| format!("invalid URL: {e}"))?;
    if let Some(previous) = app.get_webview_window(HIDDEN_FETCH_LABEL) {
        let _ = previous.destroy();
    }
    let window = WebviewWindowBuilder::new(app, HIDDEN_FETCH_LABEL, WebviewUrl::External(parsed))
        .visible(false)
        .build()
        .map_err(|e| format!("failed to create hidden webview: {e}"))?;

    const PROBE_JS: &str = r#"(() => {
      const title = document.title || "";
      const root = document.documentElement;
      const text = document.body ? document.body.innerText
        : (root ? root.textContent || "" : "");
      const captcha = /captcha|verifycenter/i.test(location.href)
        || Boolean(document.querySelector('iframe[src*="captcha"], iframe[src*="verifycenter"]'));
      return {
        ready: document.readyState,
        challenge: Boolean(document.getElementById("__waf_verification_challenge"))
          || /just a moment|attention required|checking your browser|正在进行安全检测/i.test(title),
        captcha: captcha,
        len: text ? text.trim().length : 0,
        title: title
      };
    })()"#;
    const CAPTURE_JS: &str = r#"(() => {
      const root = document.documentElement;
      return root ? root.outerHTML.slice(0, 8000000) : "";
    })()"#;

    // First try silently: pure JS proof-of-work challenges clear in ~2s.
    // If the site escalates to a slider/captcha, reveal the window so the user
    // can finish verification and we automatically capture the resulting page.
    let auto_deadline = tokio::time::Instant::now() + Duration::from_secs(12);
    let manual_deadline = tokio::time::Instant::now()
        + Duration::from_secs(timeout_secs.clamp(30, 120).min(100));
    let mut revealed = false;
    let mut captured: Option<String> = None;
    loop {
        if app.get_webview_window(HIDDEN_FETCH_LABEL).is_none() {
            break;
        }
        let now = tokio::time::Instant::now();
        if now > manual_deadline || (!revealed && now > auto_deadline) {
            break;
        }
        if let Some(raw) = eval_hidden_window(&window, PROBE_JS).await {
            if let Some(probe) = parse_eval_json(&raw) {
                let ready = probe.get("ready").and_then(|v| v.as_str()).unwrap_or("");
                let challenge = probe
                    .get("challenge")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true);
                let captcha = probe
                    .get("captcha")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let len = probe.get("len").and_then(|v| v.as_u64()).unwrap_or(0);
                if ready == "complete" && !challenge && !captcha && len > 80 {
                    if let Some(raw_html) = eval_hidden_window(&window, CAPTURE_JS).await {
                        if let Some(html) = parse_eval_json(&raw_html)
                            .and_then(|v| v.as_str().map(str::to_owned))
                        {
                            if !html.is_empty() && !is_js_challenge_html(&html) {
                                captured = Some(html);
                                break;
                            }
                        }
                    }
                }
                if !revealed && (captcha || now > auto_deadline) {
                    revealed = true;
                    let _ = window.set_title("站点验证 · 完成后自动继续");
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(350)).await;
    }
    let _ = window.destroy();

    match captured {
        Some(body) if body.len() <= MAX_FETCH_BYTES => Ok(FetchResult { body, status: 200 }),
        _ => Err("hidden webview could not clear the site challenge".into()),
    }
}

#[tauri::command]
async fn post_json(
    app: AppHandle,
    url: &str,
    headers: Option<HashMap<String, String>>,
    body: String,
    timeout_secs: Option<u64>,
) -> Result<FetchResult, String> {
    validate_post_url(url)?;
    if body.len() > 2_000_000 {
        return Err("request body is too large".into());
    }
    validate_post_headers(&headers)?;
    let client = reqwest::Client::builder()
        .user_agent(user_agent(&app))
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(timeout_secs.unwrap_or(60).min(300)))
        .build()
        .map_err(|error| format!("failed to build http client: {error}"))?;
    let mut request = client
        .post(url)
        .header("Content-Type", "application/json")
        .body(body);
    if let Some(map) = headers {
        for (key, value) in map {
            request = request.header(&key, value);
        }
    }
    let mut response = request
        .send()
        .await
        .map_err(|error| format!("request failed: {error}"))?;
    let status = response.status().as_u16();
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| format!("failed to read response body: {error}"))?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_POST_RESPONSE_BYTES {
            return Err(format!("response body exceeds {MAX_POST_RESPONSE_BYTES} bytes"));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(FetchResult {
        body: String::from_utf8_lossy(&bytes).into_owned(),
        status,
    })
}

/// Store feed content captured inside the verification WebView.
#[tauri::command]
fn save_verified_feed(
    window: WebviewWindow,
    app: AppHandle,
    url: String,
    body: String,
) -> Result<(), String> {
    // This command is reachable from a remote origin, so never trust the caller
    // or the payload. Only the isolated verification WebView may invoke it.
    if window.label() != "verification" {
        return Err("verified feeds can only be saved from the verification window".into());
    }
    {
        let mut pending = pending_verification().lock().unwrap();
        if pending.as_deref() != Some(url.as_str()) {
            return Err("verified feed does not match the pending verification request".into());
        }
        *pending = None;
    }
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("invalid feed URL".into());
    }
    if body.len() < 100 || body.len() > 5_000_000 {
        return Err("feed content has an unexpected size".into());
    }
    let head = body
        .get(..body.len().min(4096))
        .unwrap_or(&body)
        .to_ascii_lowercase();
    if !head.contains("<rss") && !head.contains("<feed") {
        return Err("captured content is not an RSS/Atom feed".into());
    }
    {
        let mut cache = verified_cache(&app).lock().unwrap();
        cache.insert(
            url,
            VerifiedFeed {
                body,
                fetched_at: now_secs(),
            },
        );
    }
    persist_cache(&app);
    Ok(())
}

/// Remove a verified cache entry so the feed is fetched from the network again.
#[tauri::command]
fn clear_verified_feed(app: AppHandle, url: String) -> Result<(), String> {
    if let Some(cache) = VERIFIED_CACHE.get() {
        cache.lock().unwrap().remove(&url);
    }
    persist_cache(&app);
    Ok(())
}

/// Whether a fresh verified copy exists for this feed URL.
#[tauri::command]
fn is_feed_verified(app: AppHandle, url: String) -> Result<bool, String> {
    let cache = verified_cache(&app).lock().unwrap();
    Ok(cache
        .get(&url)
        .map(|entry| now_secs().saturating_sub(entry.fetched_at) < VERIFIED_TTL_SECS)
        .unwrap_or(false))
}

/// Close the verification window once its captured feed has been consumed.
#[tauri::command]
fn close_verification_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("verification") {
        window.destroy().map_err(|e| e.to_string())?;
    }
    *pending_verification().lock().unwrap() = None;
    Ok(())
}

/// Open an in-app browser at the site so the user can complete an anti-bot
/// challenge. On each finished page load a script tries to fetch the feed with
/// the WebView's cookies and, on success, saves it into the verified cache.
#[tauri::command]
async fn open_verification_window(
    app: AppHandle,
    site_url: String,
    feed_url: String,
) -> Result<(), String> {
    // The in-app verification browser is desktop-only; mobile has no separate windows.
    if cfg!(target_os = "android") || cfg!(target_os = "ios") {
        return Err("当前平台暂不支持站点人机验证，请稍后重试或更换订阅地址".into());
    }

    // Recreate the window so a fresh page load runs the capture script again.
    if let Some(window) = app.get_webview_window("verification") {
        let _ = window.destroy();
    }
    *pending_verification().lock().unwrap() = Some(feed_url.clone());

    let parsed = reqwest::Url::parse(&site_url).map_err(|e| format!("invalid site URL: {e}"))?;
    let feed_literal = serde_json::to_string(&feed_url).map_err(|e| e.to_string())?;
    let script = format!(
        r#"(async () => {{
          if (window.__foxnestVerifierRunning) return;
          window.__foxnestVerifierRunning = true;
          const feedUrl = {feed_literal};
          const invoke = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
          if (!invoke) return;
          // A Cloudflare challenge may set its clearance cookie shortly after
          // the page reports a finished load, so retry for a while.
          for (let attempt = 0; attempt < 30; attempt += 1) {{
            try {{
              const title = (document.title || "").toLowerCase();
              const blocked = title.includes("just a moment") || title.includes("attention required")
                || title.includes("checking your browser");
              if (!blocked) {{
                const response = await fetch(feedUrl, {{ credentials: "include" }});
                if (response.ok) {{
                  const text = await response.text();
                  if (/<(rss|feed)\b/i.test(text)) {{
                    await invoke("save_verified_feed", {{ url: feedUrl, body: text }});
                    return;
                  }}
                }}
              }}
            }} catch (_) {{}}
            await new Promise((resolve) => setTimeout(resolve, 2000));
          }}
        }})();"#
    );

    WebviewWindowBuilder::new(&app, "verification", WebviewUrl::External(parsed))
        .title("站点验证")
        .inner_size(960.0, 720.0)
        .on_page_load(move |window, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                let _ = window.eval(&script);
            }
        })
        .build()
        .map_err(|e| format!("failed to open verification window: {e}"))?;

    Ok(())
}

#[tauri::command]
fn share_text(app: AppHandle, text: String) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use std::sync::mpsc;
        use std::time::Duration;
        use tauri::Manager;

        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "main window is not available".to_string())?;
        let (tx, rx) = mpsc::channel();
        window
            .with_webview(move |webview| {
                webview.jni_handle().exec(move |env, activity, _| {
                    let _ = tx.send(android_share_text(env, activity, &text));
                });
            })
            .map_err(|error| error.to_string())?;
        rx.recv_timeout(Duration::from_secs(10))
            .map_err(|_| "timed out while opening the Android share sheet".to_string())?
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, text);
        Err("current platform does not support the native share sheet".into())
    }
}

#[cfg(target_os = "android")]
fn android_share_text(
    env: &mut jni::JNIEnv,
    activity: &jni::objects::JObject,
    text: &str,
) -> Result<(), String> {
    use jni::objects::{JObject, JValue};

    let intent_class = env
        .find_class("android/content/Intent")
        .map_err(|error| error.to_string())?;
    let intent = env
        .new_object(&intent_class, "()V", &[])
        .map_err(|error| error.to_string())?;
    let action = env
        .new_string("android.intent.action.SEND")
        .map_err(|error| error.to_string())?;
    env.call_method(
        &intent,
        "setAction",
        "(Ljava/lang/String;)Landroid/content/Intent;",
        &[(&action).into()],
    )
    .map_err(|error| error.to_string())?;

    let mime_type = env
        .new_string("text/plain")
        .map_err(|error| error.to_string())?;
    env.call_method(
        &intent,
        "setType",
        "(Ljava/lang/String;)Landroid/content/Intent;",
        &[(&mime_type).into()],
    )
    .map_err(|error| error.to_string())?;

    let extra = env
        .new_string("android.intent.extra.TEXT")
        .map_err(|error| error.to_string())?;
    let share_text = env.new_string(text).map_err(|error| error.to_string())?;
    env.call_method(
        &intent,
        "putExtra",
        "(Ljava/lang/String;Ljava/lang/CharSequence;)Landroid/content/Intent;",
        &[(&extra).into(), (&share_text).into()],
    )
    .map_err(|error| error.to_string())?;

    let chooser = env
        .call_static_method(
            &intent_class,
            "createChooser",
            "(Landroid/content/Intent;Ljava/lang/CharSequence;)Landroid/content/Intent;",
            &[(&intent).into(), JValue::Object(&JObject::default())],
        )
        .map_err(|error| error.to_string())?
        .l()
        .map_err(|error| error.to_string())?;
    env.call_method(
        activity,
        "startActivity",
        "(Landroid/content/Intent;)V",
        &[(&chooser).into()],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(desktop)]
fn focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
                focus_main_window(app);
            }))
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_process::init());
    }

    builder
        .setup(|app| {
            // Allow the WebView asset protocol (convertFileSrc) to load locally
            // stored clipping files (screenshots, PDF, HTML, video) from the
            // runtime app data directory. The config scope uses $APPDATA, but
            // registering the resolved path here also covers custom data dirs.
            // Android's share handler writes under filesDir, which is one level
            // below app_data_dir(), so register that path on mobile too.
            if let Ok(base) = app.path().app_data_dir() {
                let dir = base.join("clippings");
                let _ = std::fs::create_dir_all(&dir);
                let _ = app.asset_protocol_scope().allow_directory(&dir, true);

                #[cfg(target_os = "android")]
                {
                    let share_dir = base.join("files").join("clippings");
                    let _ = std::fs::create_dir_all(&share_dir);
                    let _ = app.asset_protocol_scope().allow_directory(&share_dir, true);
                }
            }
            Ok(())
        })
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_foxnest_audio::init())
        .invoke_handler(tauri::generate_handler![
            fetch_url,
            post_json,
            save_verified_feed,
            clear_verified_feed,
            is_feed_verified,
            open_verification_window,
            close_verification_window,
            save_feed_token,
            get_feed_token,
            delete_feed_token,
            save_translation_api_key,
            get_translation_api_key,
            delete_translation_api_key,
            save_account_secret,
            get_account_secret,
            delete_account_secret,
            share_text,
            image_fetch::fetch_image_data_url,
            podcast_downloads::podcast_download_start,
            podcast_downloads::podcast_download_cancel,
            podcast_downloads::podcast_download_delete,
            podcast_downloads::podcast_download_clear,
            podcast_downloads::podcast_cache_status,
            podcast_downloads::podcast_local_url,
            android_updates::get_update_platform_info,
            android_updates::check_android_update,
            android_updates::install_android_update,
            clipping_files::delete_clipping_file,
            clipping_files::open_clipping_file,
            clipping_files::save_clipping_file,
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            native_host_install::install_native_host,
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            native_host_install::native_host_status
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_, _| {});
}

#[cfg(test)]
mod tests {
    use super::{validate_fetch_url, validate_post_headers, validate_post_url, MAX_POST_HEADER_VALUE_LEN, MAX_POST_HEADERS};
    use std::collections::HashMap;

    #[test]
    fn blocks_private_and_metadata_urls() {
        for url in [
            "file:///etc/passwd",
            "http://localhost/a.png",
            "http://foo.localhost/a.png",
            "http://127.0.0.1:8080/a.png",
            "http://10.0.0.1/a.png",
            "http://192.168.1.1/a.png",
            "http://169.254.169.254/latest/meta-data/",
            "http://[::1]/a.png",
            "http://[fc00::1]/a.png",
        ] {
            assert!(validate_fetch_url(url).is_err(), "expected block for {url}");
        }
    }

    #[test]
    fn allows_public_ip_literal_urls() {
        assert!(validate_fetch_url("https://93.184.216.34/a.png").is_ok());
    }

    #[test]
    fn post_url_allows_local_engines_but_blocks_metadata() {
        for url in [
            "http://127.0.0.1:11434/api/chat",
            "http://192.168.1.10:8080/v1/chat/completions",
            "https://93.184.216.34/v1/chat/completions",
        ] {
            assert!(validate_post_url(url).is_ok(), "expected allow for {url}");
        }
        for url in [
            "file:///etc/passwd",
            "ftp://example.com/v1",
            "http://user:pass@example.com/v1",
            "http://169.254.169.254/latest/meta-data/",
            "http://metadata.google.internal/computeMetadata/v1/",
            "http://[fe80::1]/",
        ] {
            assert!(validate_post_url(url).is_err(), "expected block for {url}");
        }
    }

    #[test]
    fn post_headers_reject_oversized_or_injected_values() {
        let valid = Some(HashMap::from([("Authorization".into(), "Bearer sk-test".into())]));
        assert!(validate_post_headers(&valid).is_ok());
        assert!(validate_post_headers(&None).is_ok());
        assert!(validate_post_headers(&Some(HashMap::from([(
            "Authorization".into(),
            "Bearer x\r\nX-Injected: 1".into(),
        )])))
        .is_err());
        assert!(validate_post_headers(&Some(HashMap::from([(
            "X-Big".into(),
            "v".repeat(MAX_POST_HEADER_VALUE_LEN + 1),
        )])))
        .is_err());
        let many = (0..=MAX_POST_HEADERS)
            .map(|i| (format!("X-{i}"), "1".into()))
            .collect();
        assert!(validate_post_headers(&Some(many)).is_err());
    }
}
