package com.plugin.foxnest_audio

import android.Manifest
import android.app.Activity
import android.util.Log
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

@InvokeArg
class PlayArgs {
  lateinit var id: String
  lateinit var url: String
  var title: String = ""
  var positionSecs: Double = 0.0
  var durationSecs: Double = 0.0
  var rate: Double = 1.0
}

@InvokeArg
class SeekArgs {
  var seconds: Double = 0.0
}

@InvokeArg
class SkipArgs {
  var deltaSeconds: Double = 0.0
}

@InvokeArg
class RateArgs {
  var rate: Double = 1.0
}

@InvokeArg
class OpenClippingArgs {
  lateinit var path: String
}

@TauriPlugin
class FoxnestAudioPlugin(private val activity: Activity) : Plugin(activity) {
  private var webView: WebView? = null
  private var pendingShare: JSObject? = null

  override fun load(webView: WebView) {
    super.load(webView)
    this.webView = webView
    // `trigger` targets this plugin's webview; the JS side listens via
    // addPluginListener('state', ...). Cleared on unload to avoid leaks.
    AudioRuntime.emitter = { state -> trigger("state", state) }
    // A cold launch from the share sheet arrives as the activity's starting intent.
    handleShareIntent(activity.intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    handleShareIntent(intent)
  }

  private fun handleShareIntent(intent: Intent?) {
    if (intent == null) return
    val action = intent.action
    if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return

    val mime = (intent.type ?: "").lowercase()
    val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
    val title = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.trim().orEmpty()
    // Some apps (WeChat, galleries) put the media URI in EXTRA_STREAM, others
    // only in clipData. Collect from both so image/video shares are not lost.
    val uri: Uri? = if (action == Intent.ACTION_SEND) {
      @Suppress("DEPRECATION")
      intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
        ?: intent.clipData?.let { if (it.itemCount > 0) it.getItemAt(0).uri else null }
    } else {
      intent.clipData?.let { if (it.itemCount > 0) it.getItemAt(0).uri else null }
    }
    Log.d(TAG, "handleShareIntent action=$action mime=$mime hasUri=${uri != null} textLen=${text.length}")

    if (uri != null && (mime.startsWith("image/") || mime.startsWith("video/"))) {
      val kind = if (mime.startsWith("video/")) "video" else "image"
      copyMedia(uri, mime) { path -> emitShare(kind, title, "", "", path, mime) }
      return
    }
    // Apps that share a file URI with a generic/unknown MIME: probe the actual
    // type from the content resolver so image/video shares still land.
    if (uri != null && (mime.isEmpty() || mime == "*/*" || mime == "application/octet-stream")) {
      val resolved = activity.contentResolver.getType(uri)?.lowercase().orEmpty()
      Log.d(TAG, "resolved share mime=$resolved")
      when {
        resolved.startsWith("image/") || resolved.startsWith("video/") -> {
          val kind = if (resolved.startsWith("video/")) "video" else "image"
          copyMedia(uri, resolved) { path -> emitShare(kind, title, "", "", path, resolved) }
          return
        }
      }
    }
    if (text.isNotEmpty()) {
      val kind = if (isWebUrl(text)) "link" else "note"
      val url = if (kind == "link") text else ""
      val summary = if (kind == "note") text else ""
      emitShare(kind, title, url, summary, "", "")
    } else {
      Log.w(TAG, "share ignored: no usable text or media (mime=$mime, hasUri=${uri != null})")
    }
  }

  private fun isWebUrl(value: String): Boolean {
    return value.startsWith("http://", ignoreCase = true) ||
      value.startsWith("https://", ignoreCase = true)
  }

  private fun copyMedia(uri: Uri, mime: String, onCopied: (String) -> Unit) {
    Thread {
      try {
        val extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
          ?: when {
            mime.startsWith("image/") -> mime.removePrefix("image/").substringBefore(';').takeIf { it.isNotBlank() && it != "*" } ?: "jpg"
            mime.startsWith("video/") -> mime.removePrefix("video/").substringBefore(';').takeIf { it.isNotBlank() && it != "*" } ?: "mp4"
            else -> "bin"
          }
        val dir = File(activity.filesDir, "clippings")
        dir.mkdirs()
        val file = File(dir, "${UUID.randomUUID()}.$extension")
        val input = activity.contentResolver.openInputStream(uri)
        if (input == null) {
          Log.w(TAG, "copyMedia: cannot open stream for $uri")
          activity.runOnUiThread { onCopied("") }
          return@Thread
        }
        input.use { source ->
          FileOutputStream(file).use { output -> source.copyTo(output) }
        }
        if (file.length() == 0L) {
          Log.w(TAG, "copyMedia: empty file copied from $uri")
          activity.runOnUiThread { onCopied("") }
          return@Thread
        }
        Log.d(TAG, "copyMedia: saved ${file.length()} bytes to ${file.name}")
        activity.runOnUiThread { onCopied(file.absolutePath) }
      } catch (e: Exception) {
        Log.w(TAG, "copyMedia: failed to copy $uri: ${e.message}")
        // Still surface the share so the user sees the editor instead of a
        // silent no-op; the editor handles an empty media path gracefully.
        activity.runOnUiThread { onCopied("") }
      }
    }.start()
  }

  private fun emitShare(
    kind: String,
    title: String,
    url: String,
    summary: String,
    mediaPath: String,
    mimeType: String,
  ) {
    val payload = JSObject()
    payload.put("id", UUID.randomUUID().toString())
    payload.put("kind", kind)
    payload.put("title", title)
    payload.put("url", url)
    payload.put("summary", summary)
    payload.put("mediaPath", mediaPath)
    payload.put("mimeType", mimeType)
    payload.put("source", "share")
    pendingShare = payload
    if (webView != null) trigger("share", payload)
  }

  /**
   * Open a saved clipping attachment with the system viewer. The path must
   * stay inside filesDir/clippings, and is handed over as a content:// URI so
   * the receiving app does not need access to this app's private files.
   */
  @Command
  fun openClipping(invoke: Invoke) {
    val args = invoke.parseArgs(OpenClippingArgs::class.java)
    try {
      val root = File(activity.filesDir, "clippings").canonicalPath
      val file = File(args.path).canonicalFile
      if (!file.path.startsWith(root + File.separator)) {
        invoke.reject("拒绝打开剪藏目录之外的文件")
        return
      }
      if (!file.isFile) {
        invoke.reject("文件不存在")
        return
      }
      val authority = "${activity.applicationContext.packageName}.foxnest-clippings"
      val uri = FileProvider.getUriForFile(activity.applicationContext, authority, file)
      val extension = file.extension.lowercase()
      val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension) ?: "*/*"
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, mime)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      activity.startActivity(intent)
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: "无法打开文件")
    }
  }

  /** JS calls this once on startup so cold-launch shares are not lost. */
  @Command
  fun takePendingShare(invoke: Invoke) {
    val payload = pendingShare
    pendingShare = null
    if (payload == null) invoke.resolve() else invoke.resolve(payload)
  }

  /** Android 13+ requires a runtime grant before playback notifications appear. */
  private fun ensureNotificationPermission() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    if (ContextCompat.checkSelfPermission(
        activity,
        Manifest.permission.POST_NOTIFICATIONS,
      ) == PackageManager.PERMISSION_GRANTED
    ) return
    ActivityCompat.requestPermissions(
      activity,
      arrayOf(Manifest.permission.POST_NOTIFICATIONS),
      REQUEST_POST_NOTIFICATIONS,
    )
  }

  private fun ensureService(): Boolean {
    if (AudioRuntime.service != null) return true
    return try {
      ContextCompat.startForegroundService(
        activity.applicationContext,
        Intent(activity.applicationContext, PlaybackService::class.java),
      )
      true
    } catch (e: Exception) {
      false
    }
  }

  // Rust commands return `()`; resolve null (not an empty JSObject) so serde
  // can deserialize the reply into unit.
  private fun resolveEmpty(invoke: Invoke) = invoke.resolve()

  @Command
  fun play(invoke: Invoke) {
    val args = invoke.parseArgs(PlayArgs::class.java)
    ensureNotificationPermission()
    if (!ensureService()) {
      invoke.reject("无法启动后台播放服务")
      return
    }
    AudioRuntime.withService { service ->
      try {
        service.play(
          args.id,
          args.url,
          args.title,
          args.positionSecs,
          args.durationSecs,
          args.rate,
        )
        resolveEmpty(invoke)
      } catch (e: Exception) {
        invoke.reject(e.message ?: "播放启动失败")
      }
    }
  }

  @Command
  fun pause(invoke: Invoke) {
    AudioRuntime.withService { it.pause() }
    resolveEmpty(invoke)
  }

  @Command
  fun resume(invoke: Invoke) {
    AudioRuntime.withService { it.resume() }
    resolveEmpty(invoke)
  }

  @Command
  fun seek(invoke: Invoke) {
    val args = invoke.parseArgs(SeekArgs::class.java)
    AudioRuntime.withService { it.seek(args.seconds) }
    resolveEmpty(invoke)
  }

  @Command
  fun skip(invoke: Invoke) {
    val args = invoke.parseArgs(SkipArgs::class.java)
    AudioRuntime.withService { it.skip(args.deltaSeconds) }
    resolveEmpty(invoke)
  }

  @Command
  fun setRate(invoke: Invoke) {
    val args = invoke.parseArgs(RateArgs::class.java)
    AudioRuntime.withService { it.setRate(args.rate) }
    resolveEmpty(invoke)
  }

  @Command
  fun stop(invoke: Invoke) {
    AudioRuntime.withService { it.stop() }
    resolveEmpty(invoke)
  }

  @Command
  fun getState(invoke: Invoke) {
    val service = AudioRuntime.service
    if (service == null) {
      val empty = JSObject()
      // Rust deserializes into PlaybackState, which requires a non-optional id.
      empty.put("id", "")
      empty.put("paused", true)
      empty.put("currentTime", 0.0)
      empty.put("duration", 0.0)
      empty.put("rate", 1.0)
      empty.put("buffering", false)
      empty.put("ended", false)
      invoke.resolve(empty)
      return
    }
    invoke.resolve(service.state())
  }

  companion object {
    private const val TAG = "FoxnestShare"
    private const val REQUEST_POST_NOTIFICATIONS = 1001
  }
}
