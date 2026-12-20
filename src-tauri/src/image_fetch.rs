use base64::Engine;

/// Maximum size of a single image handed to the WebView as a data URL.
const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;

/// Fetch a remote article image and return it as a data URL. The Rust HTTP
/// client avoids WebView CORS restrictions; the WebView then either saves the
/// bytes through the native dialog or hands them to the Android gallery bridge.
#[tauri::command]
pub async fn fetch_image_data_url(url: String) -> Result<String, String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("unsupported image URL".into());
    }
    let response = reqwest::get(&url).await.map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .filter(|value| value.starts_with("image/"))
        .ok_or_else(|| "response is not an image".to_string())?
        .to_string();
    let bytes = response.bytes().await.map_err(|error| error.to_string())?;
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("image too large".into());
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes.as_ref());
    Ok(format!("data:{};base64,{}", content_type, encoded))
}
