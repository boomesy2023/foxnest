const NATIVE_HOST = "com.ifox.foxnest";
const REQUEST_TIMEOUT_MS = 90000;

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function requestId() {
  return `r_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
}

/// Send one clip message to the Foxnest native host and await its reply.
function sendClip(payload) {
  return new Promise((resolve) => {
    if (!chrome.runtime || typeof chrome.runtime.connectNative !== "function") {
      resolve({ ok: false, error: "当前浏览器不支持原生消息，请使用 Chrome" });
      return;
    }
    const id = requestId();
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { port.disconnect(); } catch { /* already gone */ }
      resolve(value);
    };
    const timer = setTimeout(() => {
      finish({ ok: false, error: "连接 Foxnest 超时，请确认桌面端为最新版本" });
    }, REQUEST_TIMEOUT_MS);

    let port;
    try {
      port = chrome.runtime.connectNative(NATIVE_HOST);
    } catch {
      clearTimeout(timer);
      resolve({ ok: false, error: "找不到 Foxnest 桌面端，请先安装并按提示注册浏览器剪藏" });
      return;
    }
    port.onMessage.addListener((message) => {
      if (!message || message.id !== id) return;
      finish(message);
    });
    port.onDisconnect.addListener(() => {
      const detail = chrome.runtime.lastError && chrome.runtime.lastError.message;
      if (detail && /no.*host|not.*found|specified native messaging host/i.test(detail)) {
        finish({ ok: false, error: "未注册 Foxnest 剪藏主机，请在桌面端设置里点「安装浏览器剪藏」" });
      } else if (!settled) {
        finish({ ok: false, error: detail || "与 Foxnest 的连接中断" });
      }
    });
    port.postMessage({ id, payload });
  });
}

async function cropRegion(dataBase64, rect, viewport) {
  const bytes = base64ToBytes(dataBase64);
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const scaleX = bitmap.width / Math.max(1, viewport.width);
  const scaleY = bitmap.height / Math.max(1, viewport.height);
  const sx = Math.max(0, Math.min(bitmap.width - 1, Math.round(rect.x * scaleX)));
  const sy = Math.max(0, Math.min(bitmap.height - 1, Math.round(rect.y * scaleY)));
  const sw = Math.max(1, Math.min(bitmap.width - sx, Math.round(rect.width * scaleX)));
  const sh = Math.max(1, Math.min(bitmap.height - sy, Math.round(rect.height * scaleY)));
  const canvas = new OffscreenCanvas(sw, sh);
  canvas.getContext("2d").drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}

// Runs inside the page via executeScript. Self-contained: no closures/imports.
function selectRegionInPage() {
  return new Promise((resolve) => {
    const root = document.documentElement;
    if (root.hasAttribute("data-foxnest-selecting")) {
      resolve({ cancelled: true, reason: "已有框选在进行中" });
      return;
    }
    root.setAttribute("data-foxnest-selecting", "1");

    const meta =
      document.querySelector('meta[name="description"]')?.content ||
      document.querySelector('meta[property="og:description"]')?.content || "";
    const pageInfo = {
      title: document.title || location.hostname,
      url: location.href,
      summary: String(meta).slice(0, 500),
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };

    const overlay = document.createElement("div");
    Object.assign(overlay.style, {
      position: "fixed", left: "0", top: "0", right: "0", bottom: "0",
      zIndex: "2147483647", background: "rgba(0,0,0,0.38)",
      cursor: "crosshair", touchAction: "none", userSelect: "none",
    });
    const box = document.createElement("div");
    Object.assign(box.style, {
      position: "absolute", border: "2px solid #f59e0b",
      background: "rgba(245,158,11,0.14)", display: "none", pointerEvents: "none",
    });
    const tip = document.createElement("div");
    tip.textContent = "拖拽框选要剪藏的区域 · Esc 取消";
    Object.assign(tip.style, {
      position: "absolute", top: "16px", left: "50%", transform: "translateX(-50%)",
      background: "rgba(0,0,0,0.78)", color: "#fff", padding: "8px 14px",
      borderRadius: "6px", fontSize: "14px", whiteSpace: "nowrap", pointerEvents: "none",
    });
    overlay.appendChild(box);
    overlay.appendChild(tip);
    (document.body || root).appendChild(overlay);

    let start = null;
    let finished = false;
    const blockScroll = (event) => event.preventDefault();

    function cleanup() {
      if (finished) return;
      finished = true;
      overlay.remove();
      root.removeAttribute("data-foxnest-selecting");
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("wheel", blockScroll, true);
      window.removeEventListener("touchmove", blockScroll, true);
    }
    function onKey(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        cleanup();
        resolve({ ...pageInfo, cancelled: true });
      }
    }
    function onMove(event) {
      if (!start) return;
      const left = Math.min(start.x, event.clientX);
      const top = Math.min(start.y, event.clientY);
      box.style.display = "block";
      box.style.left = `${left}px`;
      box.style.top = `${top}px`;
      box.style.width = `${Math.abs(event.clientX - start.x)}px`;
      box.style.height = `${Math.abs(event.clientY - start.y)}px`;
    }
    function onUp(event) {
      if (!start) return;
      const rect = {
        x: Math.min(start.x, event.clientX),
        y: Math.min(start.y, event.clientY),
        width: Math.abs(event.clientX - start.x),
        height: Math.abs(event.clientY - start.y),
      };
      cleanup();
      if (rect.width < 8 || rect.height < 8) {
        resolve({ ...pageInfo, cancelled: true, reason: "选择区域太小" });
        return;
      }
      resolve({ ...pageInfo, rect });
    }
    function onCancel() {
      if (!start) return;
      cleanup();
      resolve({ ...pageInfo, cancelled: true });
    }

    overlay.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      start = { x: event.clientX, y: event.clientY };
    });
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("wheel", blockScroll, true);
    window.addEventListener("touchmove", blockScroll, true);
  });
}

async function reportSelectionResult(result) {
  const stored = { ...result, at: Date.now() };
  try {
    await chrome.storage.local.set({ foxnestSelectionResult: stored });
  } catch { /* popup may be closed */ }
  try {
    await chrome.runtime.sendMessage({ type: "foxnest-selection-result", ...result });
  } catch { /* no listener */ }
}

async function runSelectionFlow() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id || typeof tab.windowId !== "number") {
      throw new Error("没有可用的浏览器标签页");
    }
    if (/^(chrome:|chrome-extension:|edge:|moz-extension:)/.test(tab.url || "")) {
      throw new Error("浏览器内部页面不支持截图收藏");
    }

    const injected = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: selectRegionInPage,
    });
    const info = injected && injected[0] && injected[0].result;
    if (!info) throw new Error("无法在页面上启动框选，请刷新后重试");
    if (info.cancelled) {
      await reportSelectionResult({ ok: false, message: info.reason ? `已取消框选：${info.reason}` : "已取消框选" });
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 80));
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const prefix = "data:image/png;base64,";
    if (!dataUrl || !dataUrl.startsWith(prefix)) {
      throw new Error("浏览器没有返回截图内容");
    }
    const croppedBase64 = await cropRegion(dataUrl.slice(prefix.length), info.rect, info.viewport);
    const response = await sendClip({
      kind: "image",
      title: (info.title || "网页截图").slice(0, 200),
      url: info.url,
      summary: info.summary,
      tags: ["Chrome 剪藏", "框选截图"],
      source: "chrome",
      fileExt: "png",
      dataBase64: croppedBase64,
    });
    await reportSelectionResult(
      response.ok
        ? { ok: true, message: "框选截图已保存到 Foxnest，断网也可查看" }
        : { ok: false, message: `保存失败：${response.error || "未知错误"}` },
    );
  } catch (error) {
    await reportSelectionResult({ ok: false, message: (error && error.message) || String(error) });
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "foxnest-health") {
    // Ping is a no-op on the host side: round-trip proves it is reachable
    // without inserting a clipping.
    void sendClip({ kind: "ping" }).then((response) => {
      sendResponse({ ok: response.ok === true, error: response.error });
    });
    return true;
  }

  if (message.type === "foxnest-clip") {
    const payload = message.payload;
    if (!payload || typeof payload !== "object") {
      sendResponse({ ok: false, error: "剪藏内容无效" });
      return;
    }
    void sendClip(payload).then(sendResponse);
    return true;
  }

  if (message.type === "foxnest-pdf") {
    const base64 = String(message.dataBase64 || "");
    if (!base64) {
      sendResponse({ ok: false, error: "PDF 内容为空" });
      return;
    }
    void sendClip({
      ...(message.payload || {}),
      kind: "pdf",
      fileExt: "pdf",
      dataBase64: base64,
    }).then(sendResponse);
    return true;
  }

  if (message.type === "foxnest-html") {
    const html = String(message.html || "");
    if (!html) {
      sendResponse({ ok: false, error: "正文内容为空" });
      return;
    }
    void sendClip({
      ...(message.payload || {}),
      kind: "html",
      fileExt: "html",
      dataBase64: bytesToBase64(new TextEncoder().encode(html)),
    }).then(sendResponse);
    return true;
  }

  if (message.type === "foxnest-start-selection") {
    void runSelectionFlow();
    sendResponse({ ok: true, started: true });
    return;
  }
});
