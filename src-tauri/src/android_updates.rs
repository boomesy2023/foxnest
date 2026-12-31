use serde::{Deserialize, Serialize};
use tauri::{AppHandle, WebviewWindow, ipc::Channel};

// The official site hosts the Android update manifest and signed APK.
// Pro builds use an isolated manifest path and signing key (Cargo feature `pro`).
#[cfg(target_os = "android")]
const UPDATE_HOST: &str = "foxnest.ifox.dev";
#[cfg(all(target_os = "android", not(feature = "pro")))]
const UPDATE_MANIFEST_URL: &str = "https://foxnest.ifox.dev/updates/android-arm64.json";
#[cfg(all(target_os = "android", feature = "pro"))]
const UPDATE_MANIFEST_URL: &str = "https://foxnest.ifox.dev/pro/updates/android-pro-arm64.json";
#[cfg(all(target_os = "android", not(feature = "pro")))]
const UPDATE_PUBLIC_KEY: &str = "RWTmNywlLMko4883EpKTiTOx69dMRAMwN04Io60I+9ff/gYv3p0oNOhP";
#[cfg(all(target_os = "android", feature = "pro"))]
const UPDATE_PUBLIC_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEY4RDNDOTc4OERFNzEyQUUKUldTdUV1ZU5lTW5UK0k4MGZpck42aEM2bGlsWDRvZHczTmt5bVFoYUlSc25JNkcyN2JZV1IvdG8K";
#[cfg(target_os = "android")]
const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
#[cfg(target_os = "android")]
const MAX_APK_BYTES: u64 = 100 * 1024 * 1024;

#[cfg(target_os = "android")]
static PENDING_UPDATE: std::sync::Mutex<Option<AndroidUpdateManifest>> =
    std::sync::Mutex::new(None);

// Part of the Android command payloads; desktop builds keep the type but never construct it.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidUpdateManifest {
    pub version: String,
    pub version_code: u32,
    pub notes: String,
    pub pub_date: String,
    pub url: String,
    pub size: u64,
    pub sha256: String,
    pub signature: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidUpdateInfo {
    pub version: String,
    pub version_code: u32,
    pub notes: String,
    pub pub_date: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePlatformInfo {
    pub supported: bool,
    pub platform: String,
    pub current_version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidInstallResult {
    pub status: String,
}

// Channel event type still appears in Android command signatures on desktop builds.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum AndroidUpdateEvent {
    Started {
        content_length: u64,
    },
    Progress {
        downloaded: u64,
        content_length: u64,
    },
    Finished,
}

#[tauri::command]
pub fn get_update_platform_info(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<UpdatePlatformInfo, String> {
    super::require_main_window(&window)?;
    let platform = if cfg!(target_os = "android") {
        "android"
    } else if cfg!(desktop) {
        "desktop"
    } else {
        "unsupported"
    };
    Ok(UpdatePlatformInfo {
        supported: platform != "unsupported",
        platform: platform.into(),
        current_version: app.package_info().version.to_string(),
    })
}

#[tauri::command]
pub async fn check_android_update(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<Option<AndroidUpdateInfo>, String> {
    super::require_main_window(&window)?;

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(None)
    }

    #[cfg(target_os = "android")]
    {
        use semver::Version;

        let current_version = app.package_info().version.to_string();
        let current =
            Version::parse(&current_version).map_err(|_| "当前应用版本无效".to_string())?;
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .map_err(|error| format!("无法创建更新客户端：{error}"))?;
        let response = client
            .get(UPDATE_MANIFEST_URL)
            .send()
            .await
            .map_err(|_| "检查更新失败，请检查网络后重试".to_string())?;
        if !response.status().is_success() {
            return Err(format!(
                "检查更新失败（HTTP {}）",
                response.status().as_u16()
            ));
        }
        if response.content_length().unwrap_or(0) > MAX_MANIFEST_BYTES {
            return Err("更新信息过大".into());
        }
        let bytes = response
            .bytes()
            .await
            .map_err(|_| "读取更新信息失败".to_string())?;
        if bytes.len() as u64 > MAX_MANIFEST_BYTES {
            return Err("更新信息过大".into());
        }
        let manifest: AndroidUpdateManifest =
            serde_json::from_slice(&bytes).map_err(|_| "更新信息格式无效".to_string())?;
        validate_manifest(&manifest)?;
        let next = Version::parse(&manifest.version).map_err(|_| "更新版本号无效".to_string())?;
        if next <= current {
            *PENDING_UPDATE.lock().unwrap() = None;
            return Ok(None);
        }

        *PENDING_UPDATE.lock().unwrap() = Some(manifest.clone());
        Ok(Some(AndroidUpdateInfo {
            version: manifest.version,
            version_code: manifest.version_code,
            notes: manifest.notes,
            pub_date: manifest.pub_date,
            size: manifest.size,
            sha256: manifest.sha256,
        }))
    }
}

#[tauri::command]
pub async fn install_android_update(
    window: WebviewWindow,
    app: AppHandle,
    on_event: Channel<AndroidUpdateEvent>,
) -> Result<AndroidInstallResult, String> {
    super::require_main_window(&window)?;

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, on_event);
        Err("当前平台不支持应用内更新".into())
    }

    #[cfg(target_os = "android")]
    {
        let manifest = PENDING_UPDATE
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| "请先检查更新".to_string())?;
        let apk_path = download_and_verify(&app, &manifest, on_event).await?;
        let status = launch_package_installer(&app, &apk_path)?;
        Ok(AndroidInstallResult { status })
    }
}

#[cfg(target_os = "android")]
fn validate_manifest(manifest: &AndroidUpdateManifest) -> Result<(), String> {
    use reqwest::Url;

    if manifest.version_code == 0 || manifest.notes.len() > 10_000 || manifest.pub_date.len() > 64 {
        return Err("更新信息无效".into());
    }
    if manifest.size == 0 || manifest.size > MAX_APK_BYTES {
        return Err("更新包大小无效".into());
    }
    if manifest.sha256.len() != 64 || !manifest.sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("更新包校验值无效".into());
    }
    if manifest.signature.len() > 16_384 || manifest.signature.is_empty() {
        return Err("更新包签名无效".into());
    }
    let url = Url::parse(&manifest.url).map_err(|_| "更新包地址无效".to_string())?;
    #[cfg(not(feature = "pro"))]
    let allowed_prefix = "/downloads/";
    #[cfg(feature = "pro")]
    let allowed_prefix = "/pro/downloads/";
    if url.scheme() != "https"
        || url.host_str() != Some(UPDATE_HOST)
        || !url.username().is_empty()
        || !url.password().unwrap_or_default().is_empty()
        || !url.path().starts_with(allowed_prefix)
    {
        return Err("更新包地址不受信任".into());
    }
    Ok(())
}

#[cfg(target_os = "android")]
async fn download_and_verify(
    app: &AppHandle,
    manifest: &AndroidUpdateManifest,
    on_event: Channel<AndroidUpdateEvent>,
) -> Result<std::path::PathBuf, String> {
    use sha2::{Digest, Sha256};
    use std::fs::{self, File};
    use std::io::Write;
    use std::path::PathBuf;
    use std::time::Duration;
    use tauri::Manager;

    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("无法访问更新缓存：{error}"))?;
    fs::create_dir_all(&cache_dir).map_err(|error| format!("无法创建更新缓存：{error}"))?;
    let apk_path = cache_dir.join(format!(
        "foxnest-update-{}-{}.apk",
        manifest.version, manifest.version_code
    ));
    if apk_path.exists() && verify_apk(&apk_path, manifest).is_ok() {
        let _ = on_event.send(AndroidUpdateEvent::Started {
            content_length: manifest.size,
        });
        let _ = on_event.send(AndroidUpdateEvent::Progress {
            downloaded: manifest.size,
            content_length: manifest.size,
        });
        let _ = on_event.send(AndroidUpdateEvent::Finished);
        return Ok(apk_path);
    }

    let temp_path: PathBuf = apk_path.with_extension("apk.part");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15 * 60))
        .build()
        .map_err(|error| format!("无法创建下载客户端：{error}"))?;
    let mut response = client
        .get(&manifest.url)
        .send()
        .await
        .map_err(|_| "下载更新失败，请检查网络后重试".to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "下载更新失败（HTTP {}）",
            response.status().as_u16()
        ));
    }
    if let Some(content_length) = response.content_length() {
        if content_length != manifest.size {
            let _ = fs::remove_file(&temp_path);
            return Err("更新包大小与更新信息不一致".into());
        }
    }

    let _ = on_event.send(AndroidUpdateEvent::Started {
        content_length: manifest.size,
    });
    let mut file = File::create(&temp_path).map_err(|error| format!("无法保存更新包：{error}"))?;
    let mut downloaded = 0_u64;
    let mut last_reported = 0_u64;
    let mut hasher = Sha256::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "下载更新失败".to_string())?
    {
        downloaded = downloaded
            .checked_add(chunk.len() as u64)
            .ok_or_else(|| "更新包大小无效".to_string())?;
        if downloaded > manifest.size {
            drop(file);
            let _ = fs::remove_file(&temp_path);
            return Err("更新包超过声明大小".into());
        }
        file.write_all(&chunk)
            .map_err(|error| format!("保存更新包失败：{error}"))?;
        hasher.update(&chunk);
        if downloaded - last_reported >= 512 * 1024 || downloaded == manifest.size {
            let _ = on_event.send(AndroidUpdateEvent::Progress {
                downloaded,
                content_length: manifest.size,
            });
            last_reported = downloaded;
        }
    }
    file.flush()
        .map_err(|error| format!("保存更新包失败：{error}"))?;
    drop(file);

    let actual_hash = hex::encode(hasher.finalize());
    if !actual_hash.eq_ignore_ascii_case(&manifest.sha256) {
        let _ = fs::remove_file(&temp_path);
        return Err("更新包 SHA-256 校验失败".into());
    }
    verify_apk(&temp_path, manifest).map_err(|error| {
        let _ = fs::remove_file(&temp_path);
        error
    })?;
    fs::rename(&temp_path, &apk_path).map_err(|error| format!("无法保存更新包：{error}"))?;
    let _ = on_event.send(AndroidUpdateEvent::Finished);
    Ok(apk_path)
}

#[cfg(target_os = "android")]
fn verify_apk(path: &std::path::Path, manifest: &AndroidUpdateManifest) -> Result<(), String> {
    use minisign_verify::{Error, PublicKey, Signature};
    use sha2::{Digest, Sha256};
    use std::fs::File;
    use std::io::Read;

    let public_key =
        PublicKey::from_base64(UPDATE_PUBLIC_KEY).map_err(|_| "应用内更新公钥无效".to_string())?;
    let signature =
        Signature::decode(&manifest.signature).map_err(|_| "更新包签名格式无效".to_string())?;
    let version_marker = format!("\tversion:{}", manifest.version);
    if !signature.trusted_comment().ends_with(&version_marker) {
        return Err("更新包签名版本不匹配".into());
    }
    let metadata = std::fs::metadata(path).map_err(|error| format!("无法读取更新包：{error}"))?;
    if metadata.len() != manifest.size {
        return Err("更新包大小与更新信息不一致".into());
    }

    let verify_stream = public_key.verify_stream(&signature);
    if !matches!(&verify_stream, Err(Error::UnsupportedLegacyMode)) {
        let mut verifier = verify_stream.map_err(|_| "更新包签名密钥不匹配".to_string())?;
        let mut file = File::open(path).map_err(|error| format!("无法读取更新包：{error}"))?;
        let mut hasher = Sha256::new();
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            let count = file
                .read(&mut buffer)
                .map_err(|error| format!("无法读取更新包：{error}"))?;
            if count == 0 {
                break;
            }
            hasher.update(&buffer[..count]);
            verifier.update(&buffer[..count]);
        }
        if !hex::encode(hasher.finalize()).eq_ignore_ascii_case(&manifest.sha256) {
            return Err("更新包 SHA-256 校验失败".into());
        }
        return verifier.finalize().map_err(|_| "更新包签名校验失败".into());
    }

    let bytes = std::fs::read(path).map_err(|error| format!("无法读取更新包：{error}"))?;
    if !hex::encode(Sha256::digest(&bytes)).eq_ignore_ascii_case(&manifest.sha256) {
        return Err("更新包 SHA-256 校验失败".into());
    }
    public_key
        .verify(&bytes, &signature, true)
        .map_err(|_| "更新包签名校验失败".into())
}

#[cfg(target_os = "android")]
fn launch_package_installer(app: &AppHandle, apk_path: &std::path::Path) -> Result<String, String> {
    use std::sync::mpsc;
    use std::time::Duration;
    use tauri::Manager;

    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main window is not available".to_string())?;
    let apk_path = apk_path.to_path_buf();
    let (tx, rx) = mpsc::channel();
    window
        .with_webview(move |webview| {
            webview.jni_handle().exec(move |env, activity, _| {
                let _ = tx.send(android_launch_package_installer(env, activity, &apk_path));
            });
        })
        .map_err(|error| error.to_string())?;
    rx.recv_timeout(Duration::from_secs(10))
        .map_err(|_| "打开系统安装器超时".to_string())?
}

#[cfg(target_os = "android")]
fn android_launch_package_installer(
    env: &mut jni::JNIEnv,
    activity: &jni::objects::JObject,
    apk_path: &std::path::Path,
) -> Result<String, String> {
    use jni::objects::{JString, JValue};
    use jni::sys::jint;

    let build_version = env
        .find_class("android/os/Build$VERSION")
        .map_err(|error| error.to_string())?;
    let sdk_int = env
        .get_static_field(&build_version, "SDK_INT", "I")
        .map_err(|error| error.to_string())?
        .i()
        .map_err(|error| error.to_string())?;

    if sdk_int >= 26 {
        let package_manager = env
            .call_method(
                activity,
                "getPackageManager",
                "()Landroid/content/pm/PackageManager;",
                &[],
            )
            .map_err(|error| error.to_string())?
            .l()
            .map_err(|error| error.to_string())?;
        let package_manager_class = env
            .find_class("android/content/pm/PackageManager")
            .map_err(|error| error.to_string())?;
        let can_install_method = env
            .get_method_id(&package_manager_class, "canRequestPackageInstalls", "()Z")
            .map_err(|error| error.to_string())?;
        let can_install = unsafe {
            env.call_method_unchecked(
                &package_manager,
                can_install_method,
                jni::signature::ReturnType::Primitive(jni::signature::Primitive::Boolean),
                &[],
            )
        }
        .map_err(|error| error.to_string())?
        .z()
        .map_err(|error| error.to_string())?;
        if !can_install {
            open_unknown_sources_settings(env, activity)?;
            return Ok("permission_requested".into());
        }
    }

    let file_class = env
        .find_class("java/io/File")
        .map_err(|error| error.to_string())?;
    let path = apk_path
        .to_str()
        .ok_or_else(|| "更新包路径无效".to_string())?;
    let path = env.new_string(path).map_err(|error| error.to_string())?;
    let file = env
        .new_object(&file_class, "(Ljava/lang/String;)V", &[(&path).into()])
        .map_err(|error| error.to_string())?;

    let package_name = env
        .call_method(activity, "getPackageName", "()Ljava/lang/String;", &[])
        .map_err(|error| error.to_string())?
        .l()
        .map_err(|error| error.to_string())?;
    let package_name: JString = package_name.into();
    let package_name = env
        .get_string(&package_name)
        .map_err(|error| error.to_string())?
        .to_string_lossy()
        .into_owned();
    let package_name = env
        .new_string(format!("{}.fileprovider", package_name))
        .map_err(|error| error.to_string())?;

    let class_loader = env
        .call_method(activity, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])
        .map_err(|error| error.to_string())?
        .l()
        .map_err(|error| error.to_string())?;
    let file_provider_name = env
        .new_string("androidx.core.content.FileProvider")
        .map_err(|error| error.to_string())?;
    let file_provider: jni::objects::JClass = env
        .call_method(
            &class_loader,
            "loadClass",
            "(Ljava/lang/String;)Ljava/lang/Class;",
            &[(&file_provider_name).into()],
        )
        .map_err(|error| error.to_string())?
        .l()
        .map_err(|error| error.to_string())?
        .into();
    let uri = env
        .call_static_method(
            &file_provider,
            "getUriForFile",
            "(Landroid/content/Context;Ljava/lang/String;Ljava/io/File;)Landroid/net/Uri;",
            &[activity.into(), (&package_name).into(), (&file).into()],
        )
        .map_err(|error| error.to_string())?
        .l()
        .map_err(|error| error.to_string())?;

    let intent_class = env
        .find_class("android/content/Intent")
        .map_err(|error| error.to_string())?;
    let intent = env
        .new_object(&intent_class, "()V", &[])
        .map_err(|error| error.to_string())?;
    let action = env
        .new_string("android.intent.action.VIEW")
        .map_err(|error| error.to_string())?;
    env.call_method(
        &intent,
        "setAction",
        "(Ljava/lang/String;)Landroid/content/Intent;",
        &[(&action).into()],
    )
    .map_err(|error| error.to_string())?;
    let mime_type = env
        .new_string("application/vnd.android.package-archive")
        .map_err(|error| error.to_string())?;
    env.call_method(
        &intent,
        "setDataAndType",
        "(Landroid/net/Uri;Ljava/lang/String;)Landroid/content/Intent;",
        &[(&uri).into(), (&mime_type).into()],
    )
    .map_err(|error| error.to_string())?;
    let flags: jint = 1 | 0x10000000;
    env.call_method(
        &intent,
        "setFlags",
        "(I)Landroid/content/Intent;",
        &[JValue::Int(flags)],
    )
    .map_err(|error| error.to_string())?;
    env.call_method(
        activity,
        "startActivity",
        "(Landroid/content/Intent;)V",
        &[(&intent).into()],
    )
    .map_err(|error| error.to_string())?;
    Ok("installer_opened".into())
}

#[cfg(target_os = "android")]
fn open_unknown_sources_settings(
    env: &mut jni::JNIEnv,
    activity: &jni::objects::JObject,
) -> Result<(), String> {
    use jni::objects::JString;

    let uri_class = env
        .find_class("android/net/Uri")
        .map_err(|error| error.to_string())?;
    let package_name = env
        .call_method(activity, "getPackageName", "()Ljava/lang/String;", &[])
        .map_err(|error| error.to_string())?
        .l()
        .map_err(|error| error.to_string())?;
    let package_name: JString = package_name.into();
    let package_name = env
        .get_string(&package_name)
        .map_err(|error| error.to_string())?
        .to_string_lossy()
        .into_owned();
    let uri_text = env
        .new_string(format!("package:{}", package_name))
        .map_err(|error| error.to_string())?;
    let uri = env
        .call_static_method(
            &uri_class,
            "parse",
            "(Ljava/lang/String;)Landroid/net/Uri;",
            &[(&uri_text).into()],
        )
        .map_err(|error| error.to_string())?
        .l()
        .map_err(|error| error.to_string())?;
    let intent_class = env
        .find_class("android/content/Intent")
        .map_err(|error| error.to_string())?;
    let action = env
        .new_string("android.settings.MANAGE_UNKNOWN_APP_SOURCES")
        .map_err(|error| error.to_string())?;
    let intent = env
        .new_object(
            &intent_class,
            "(Ljava/lang/String;Landroid/net/Uri;)V",
            &[(&action).into(), (&uri).into()],
        )
        .map_err(|error| error.to_string())?;
    env.call_method(
        activity,
        "startActivity",
        "(Landroid/content/Intent;)V",
        &[(&intent).into()],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}
