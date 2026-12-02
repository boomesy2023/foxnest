package com.plugin.foxnest_audio

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.core.content.ContextCompat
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

    val mime = intent.type ?: ""
    val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
    val title = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.trim().orEmpty()
    val uri: Uri? = if (action == Intent.ACTION_SEND) {
      @Suppress("DEPRECATION")
      intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
    } else {
      intent.clipData?.let { if (it.itemCount > 0) it.getItemAt(0).uri else null }
    }

    if (mime.startsWith("image/") && uri != null) {
      copyMedia(uri, mime) { path -> emitShare("image", title, "", "", path, mime) }
      return
    }
    if (mime.startsWith("video/") && uri != null) {
      copyMedia(uri, mime) { path -> emitShare("video", title, "", "", path, mime) }
      return
    }
    if (text.isNotEmpty()) {
      val kind = if (isWebUrl(text)) "link" else "note"
      val url = if (kind == "link") text else ""
      val summary = if (kind == "note") text else ""
      emitShare(kind, title, url, summary, "", "")
    }
  }

  private fun isWebUrl(value: String): Boolean {
    return value.startsWith("http://", ignoreCase = true) ||
      value.startsWith("https://", ignoreCase = true)
  }

  private fun copyMedia(uri: Uri, mime: String, onCopied: (String) -> Unit) {
    Thread {
      try {
        val extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "bin"
        val dir = File(activity.filesDir, "clippings")
        dir.mkdirs()
        val file = File(dir, "${UUID.randomUUID()}.$extension")
        activity.contentResolver.openInputStream(uri)?.use { input ->
          FileOutputStream(file).use { output -> input.copyTo(output) }
        } ?: return@Thread
        activity.runOnUiThread { onCopied(file.absolutePath) }
      } catch (e: Exception) {
        // Ignore shares we cannot read; the app stays usable.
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

  /** JS calls this once on startup so cold-launch shares are not lost. */
  @Command
  fun takePendingShare(invoke: Invoke) {
    val payload = pendingShare
    pendingShare = null
    if (payload == null) invoke.resolve() else invoke.resolve(payload)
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
}
