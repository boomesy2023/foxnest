use base64::Engine;
use std::time::Duration;

/// Maximum size of a single image handed to the WebView as a data URL.
const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;
const FETCH_TIMEOUT_SECS: u64 = 20;

/// Fetch a remote article image and return it as a data URL. The Rust HTTP
/// client avoids WebView CORS restrictions; the WebView then either saves the
/// bytes through the native dialog or hands them to the Android gallery bridge.
///
/// Image URLs come from external article content, so they go through the same
/// SSRF guard as feed fetches. Redirects are disabled to prevent a public URL
/// from bouncing into a private network address, and the body is read in
/// chunks so an oversized response cannot exhaust the process heap.
#[tauri::command]
pub async fn fetch_image_data_url(url: String) -> Result<String, String> {
    super::validate_fetch_url(&url)?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(FETCH_TIMEOUT_SECS))
        .build()
        .map_err(|error| format!("failed to build http client: {error}"))?;
    let mut response = client.get(&url).send().await.map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.split(';').next().unwrap_or_default().trim().to_ascii_lowercase())
        .filter(|value| value.starts_with("image/") && !value.contains([',', ' ', '\r', '\n']))
        .ok_or_else(|| "response is not an image".to_string())?;

    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        if bytes.len().saturating_add(chunk.len()) > MAX_IMAGE_BYTES {
            return Err("image too large".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes.as_slice());
    Ok(format!("data:{content_type};base64,{encoded}"))
}
