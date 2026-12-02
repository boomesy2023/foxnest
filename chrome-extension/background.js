const DEFAULT_TIMEOUT_MS = 6000;
const PDF_TIMEOUT_MS = 60000;
const HTML_TIMEOUT_MS = 60000;
const IMAGE_TIMEOUT_MS = 30000;

function isLoopbackEndpoint(value) {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]") &&
      Boolean(url.port)
    );
  } catch {
    return false;
  }
}

function healthEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    url.pathname = "/health";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return endpoint;
  }
}

function pdfEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    url.pathname = "/clip-pdf";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return endpoint;
  }
}

function htmlEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    url.pathname = "/clip-html";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return endpoint;
  }
}

function imageEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    url.pathname = "/clip-image";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return endpoint;
  }
}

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

async function uploadImage(endpoint, token, dataBase64, payload) {
  if (!isLoopbackEndpoint(endpoint)) {
    return { ok: false, error: "接口地址必须是本机 127.0.0.1 或 localhost" };
  }
  if (!token) return { ok: false, error: "请先在插件中填写连接令牌" };
  if (!dataBase64) return { ok: false, error: "截图内容为空" };

  let body;
  try {
    body = base64ToBytes(dataBase64);
  } catch {
    return { ok: false, error: "截图数据格式无效" };
  }
  if (body.length > 20 * 1024 * 1024) {
    return { ok: false, error: "截图超过 20 MB，请缩小选择区域" };
  }

  let url;
  try {
    url = new URL(imageEndpoint(endpoint));
    const params = new URLSearchParams();
    params.set("title", String(payload.title || "网页截图"));
    params.set("url", String(payload.url || ""));
    params.set("summary", String(payload.summary || ""));
    params.set("tags", (payload.tags || []).join(","));
    params.set("source", String(payload.source || "chrome"));
    url.search = params.toString();
  } catch {
    return { ok: false, error: "接口地址无效" };
  }

  return sendRequest(url.toString(), {
    method: "POST",
    headers: {
      "Content-Type": "image/png",
      "X-Foxnest-Token": token,
    },
    body,
  }, IMAGE_TIMEOUT_MS);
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
      position: "fixed",
      left: "0",
      top: "0",
      right: "0",
      bottom: "0",
      zIndex: "2147483647",
      background: "rgba(0,0,0,0.38)",
      cursor: "crosshair",
      touchAction: "none",
      userSelect: "none",
    });
    const box = document.createElement("div");
    Object.assign(box.style, {
      position: "absolute",
      border: "2px solid #f59e0b",
      background: "rgba(245,158,11,0.14)",
      display: "none",
      pointerEvents: "none",
    });
    const tip = document.createElement("div");
    tip.textContent = "拖拽框选要剪藏的区域 · Esc 取消";
    Object.assign(tip.style, {
      position: "absolute",
      top: "16px",
      left: "50%",
      transform: "translateX(-50%)",
      background: "rgba(0,0,0,0.78)",
      color: "#fff",
      padding: "8px 14px",
      borderRadius: "6px",
      fontSize: "14px",
      whiteSpace: "nowrap",
      pointerEvents: "none",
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
  } catch {
    // The popup may have been closed; user can still retry.
  }
  try {
    await chrome.runtime.sendMessage({ type: "foxnest-selection-result", ...result });
  } catch {
    // No extension page is listening; the stored result is enough.
  }
}

async function runSelectionFlow(endpoint, token) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id || typeof tab.windowId !== "number") {
      throw new Error("没有可用的浏览器标签页");
    }
    if (/^(chrome:|chrome-extension:|edge:|moz-extension:)/.test(tab.url || "")) {
      throw new Error("浏览器内部页面不支持截图收藏");
    }

    const injected = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: selectRegionInPage,
    });
    const info = injected && injected[0] && injected[0].result;
    if (!info) throw new Error("无法在页面上启动框选，请刷新后重试");
    if (info.cancelled) {
      await reportSelectionResult({ ok: false, message: info.reason ? `已取消框选：${info.reason}` : "已取消框选" });
      return;
    }

    // Let the page repaint after the selection overlay is removed.
    await new Promise((resolve) => setTimeout(resolve, 80));
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const prefix = "data:image/png;base64,";
    if (!dataUrl || !dataUrl.startsWith(prefix)) {
      throw new Error("浏览器没有返回截图内容");
    }
    const croppedBase64 = await cropRegion(dataUrl.slice(prefix.length), info.rect, info.viewport);
    const response = await uploadImage(endpoint, token, croppedBase64, {
      title: (info.title || "网页截图").slice(0, 200),
      url: info.url,
      summary: info.summary,
      tags: ["Chrome 剪藏", "框选截图"],
      source: "chrome",
    });
    await reportSelectionResult(
      response.ok
        ? { ok: true, message: "框选截图已保存到 Foxnest，断网也可查看" }
        : { ok: false, message: `保存失败：${response.error || "未知错误"}` },
    );
  } catch (error) {
    await reportSelectionResult({
      ok: false,
      message: (error && error.message) || String(error),
    });
  }
}

async function sendRequest(url, options, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let data = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // Keep the raw body when the endpoint does not return JSON.
    }
    if (!response.ok) {
      const detail = data && typeof data === "object" && data.error ? String(data.error) : "";
      return { ok: false, status: response.status, error: detail || `服务端返回 ${response.status}`, data };
    }
    return { ok: true, status: response.status, data };
  } catch (error) {
    let message = String((error && error.message) || error || "");
    if (error && error.name === "AbortError") message = "连接超时";
    if (message === "Failed to fetch") {
      message = "无法连接 Foxnest 桥接，请确认桌面端已开启桥接、令牌正确且为最新版本";
    }
    return { ok: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "foxnest-health") {
    const endpoint = String(message.endpoint || "").trim();
    const token = String(message.token || "").trim();
    if (!isLoopbackEndpoint(endpoint)) {
      sendResponse({ ok: false, error: "接口地址必须是本机 127.0.0.1 或 localhost" });
      return;
    }
    void sendRequest(healthEndpoint(endpoint), {
      method: "GET",
      headers: { "X-Foxnest-Token": token },
    }).then(sendResponse);
    return true;
  }

  if (message.type === "foxnest-html") {
    const endpoint = String(message.endpoint || "").trim();
    const token = String(message.token || "").trim();
    const payload = message.payload || {};
    const html = String(message.html || "");
    if (!isLoopbackEndpoint(endpoint)) {
      sendResponse({ ok: false, error: "接口地址必须是本机 127.0.0.1 或 localhost" });
      return;
    }
    if (!token) {
      sendResponse({ ok: false, error: "请先在插件中填写连接令牌" });
      return;
    }
    if (!html) {
      sendResponse({ ok: false, error: "正文内容为空" });
      return;
    }
    const body = new TextEncoder().encode(html);
    if (body.length > 5 * 1024 * 1024) {
      sendResponse({ ok: false, error: "正文快照超过 5 MB，请改用链接剪藏" });
      return;
    }

    let url;
    try {
      url = new URL(htmlEndpoint(endpoint));
      const params = new URLSearchParams();
      params.set("title", String(payload.title || "网页正文快照"));
      params.set("url", String(payload.url || ""));
      params.set("summary", String(payload.summary || ""));
      params.set("tags", (payload.tags || []).join(","));
      params.set("source", String(payload.source || "chrome"));
      url.search = params.toString();
    } catch {
      sendResponse({ ok: false, error: "接口地址无效" });
      return;
    }

    void sendRequest(url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Foxnest-Token": token,
      },
      body,
    }, HTML_TIMEOUT_MS).then(sendResponse);
    return true;
  }

  if (message.type === "foxnest-image") {
    const endpoint = String(message.endpoint || "").trim();
    const token = String(message.token || "").trim();
    const dataBase64 = String(message.dataBase64 || "");
    void uploadImage(endpoint, token, dataBase64, message.payload || {}).then(sendResponse);
    return true;
  }

  if (message.type === "foxnest-start-selection") {
    const endpoint = String(message.endpoint || "").trim();
    const token = String(message.token || "").trim();
    if (!isLoopbackEndpoint(endpoint)) {
      sendResponse({ ok: false, error: "接口地址必须是本机 127.0.0.1 或 localhost" });
      return;
    }
    if (!token) {
      sendResponse({ ok: false, error: "请先在插件中填写连接令牌" });
      return;
    }
    void runSelectionFlow(endpoint, token);
    sendResponse({ ok: true, started: true });
    return;
  }

  if (message.type === "foxnest-pdf") {
    const endpoint = String(message.endpoint || "").trim();
    const token = String(message.token || "").trim();
    const payload = message.payload || {};
    const dataBase64 = String(message.dataBase64 || "");
    if (!isLoopbackEndpoint(endpoint)) {
      sendResponse({ ok: false, error: "接口地址必须是本机 127.0.0.1 或 localhost" });
      return;
    }
    if (!token) {
      sendResponse({ ok: false, error: "请先在插件中填写连接令牌" });
      return;
    }
    if (!dataBase64) {
      sendResponse({ ok: false, error: "PDF 内容为空" });
      return;
    }
    let body;
    try {
      body = base64ToBytes(dataBase64);
    } catch {
      sendResponse({ ok: false, error: "PDF 数据格式无效" });
      return;
    }
    if (body.length > 50 * 1024 * 1024) {
      sendResponse({ ok: false, error: "PDF 超过 50 MB，请缩短页面或改用链接剪藏" });
      return;
    }

    let url;
    try {
      url = new URL(pdfEndpoint(endpoint));
      const params = new URLSearchParams();
      params.set("title", String(payload.title || "网页 PDF 剪藏"));
      params.set("url", String(payload.url || ""));
      params.set("summary", String(payload.summary || ""));
      params.set("tags", (payload.tags || []).join(","));
      params.set("source", String(payload.source || "chrome"));
      url.search = params.toString();
    } catch {
      sendResponse({ ok: false, error: "接口地址无效" });
      return;
    }

    void sendRequest(url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/pdf",
        "X-Foxnest-Token": token,
      },
      body,
    }, PDF_TIMEOUT_MS).then(sendResponse);
    return true;
  }

  if (message.type === "foxnest-clip") {
    const endpoint = String(message.endpoint || "").trim();
    const token = String(message.token || "").trim();
    const payload = message.payload;
    if (!isLoopbackEndpoint(endpoint)) {
      sendResponse({ ok: false, error: "接口地址必须是本机 127.0.0.1 或 localhost" });
      return;
    }
    if (!token) {
      sendResponse({ ok: false, error: "请先在插件中填写连接令牌" });
      return;
    }
    if (!payload || typeof payload !== "object") {
      sendResponse({ ok: false, error: "剪藏内容无效" });
      return;
    }
    void sendRequest(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Foxnest-Token": token,
      },
      body: JSON.stringify(payload),
    }).then(sendResponse);
    return true;
  }
});
