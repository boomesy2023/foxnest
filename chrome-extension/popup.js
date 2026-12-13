const statusBox = document.getElementById("status");
const actionButtons = Array.from(document.querySelectorAll(".actions button"));

function setStatus(message, ok = true) {
  statusBox.textContent = message;
  statusBox.className = `status show ${ok ? "ok" : "error"}`;
}

function clearStatus() {
  statusBox.textContent = "";
  statusBox.className = "status";
}

function setBusy(busy) {
  actionButtons.forEach((button) => { button.disabled = busy; });
}

function collectPageData(mode) {
  const selection = window.getSelection();
  let anchorNode = selection && selection.anchorNode;
  if (anchorNode && anchorNode.nodeType !== 1) anchorNode = anchorNode.parentElement;
  const anchorElement = anchorNode && anchorNode.closest ? anchorNode : null;
  const selectedAnchor = anchorElement ? anchorElement.closest("a") : null;

  const meta =
    document.querySelector('meta[name="description"]')?.content ||
    document.querySelector('meta[property="og:description"]')?.content || "";

  return {
    mode,
    url: location.href,
    title: document.title || location.hostname,
    summary: String(meta).slice(0, 500),
    selection: (selection && selection.toString().trim()) || "",
    selectedAnchor: selectedAnchor ? selectedAnchor.href : "",
  };
}

function buildPayload(page) {
  const tags = ["Chrome 剪藏"];
  if (page.mode === "page") {
    return {
      kind: "link",
      title: page.title.slice(0, 200),
      url: page.url,
      summary: page.summary,
      tags,
      source: "chrome",
    };
  }
  if (page.mode === "selection") {
    const text = page.selection.trim();
    if (!text) throw new Error("请先在页面上选中文字或带链接的内容");
    const isLink = /^https?:\/\//i.test(page.selectedAnchor);
    return {
      kind: isLink ? "link" : "note",
      title: (isLink ? page.selectedAnchor : text).slice(0, 200),
      url: isLink ? page.selectedAnchor : page.url,
      summary: text.slice(0, 4000),
      tags: [...tags, "选中内容"],
      source: "chrome",
    };
  }
  throw new Error("未知的剪藏方式");
}

async function collectActiveTab(mode) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) throw new Error("没有可用的浏览器标签页");
  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, func: collectPageData, args: [mode],
  });
  const page = results && results[0] && results[0].result;
  if (!page) throw new Error("无法读取当前页面，请刷新后重试");
  return page;
}

// Runs inside the page via executeScript. Self-contained: no closures/imports.
async function extractArticleSnapshot() {
  const ALLOWED_TAGS = new Set([
    "P", "BR", "H1", "H2", "H3", "H4", "H5", "H6", "STRONG", "B", "EM", "I", "U", "S", "MARK",
    "SMALL", "SUB", "SUP", "UL", "OL", "LI", "DL", "DT", "DD", "BLOCKQUOTE", "PRE", "CODE", "HR",
    "A", "IMG", "FIGURE", "FIGCAPTION", "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD", "DIV", "SPAN",
  ]);
  const title = document.title || location.hostname;
  const url = location.href;
  const meta =
    document.querySelector('meta[name="description"]')?.content ||
    document.querySelector('meta[property="og:description"]')?.content || "";

  const candidates = Array.from(document.querySelectorAll("article, main, [role=main], .article-body, .post-content, .entry-content, #content"));
  let root = null;
  let best = 0;
  for (const node of candidates) {
    const len = (node.innerText || node.textContent || "").trim().length;
    if (len > best) { best = len; root = node; }
  }
  if (!root || best < 200) {
    const blocks = Array.from(document.querySelectorAll("body > div, body > section, body > article"));
    for (const node of blocks) {
      const len = (node.innerText || node.textContent || "").trim().length;
      if (len > best) { best = len; root = node; }
    }
  }
  if (!root || best < 200) throw new Error("未能提取到正文，这个页面可能不是文章页");

  const clone = root.cloneNode(true);
  const noise = clone.querySelectorAll("script,style,nav,header,footer,aside,form,iframe,object,embed,button,select,textarea,video,audio,svg,[class*=comment],[class*=sidebar],[class*=advert],[class*=ad-],[id*=comment]");
  noise.forEach((node) => node.remove());

  const all = clone.querySelectorAll("*");
  all.forEach((el) => {
    if (el.tagName === "A") {
      const href = el.getAttribute("href");
      if (href) {
        try {
          const normalized = new URL(href, url).href;
          if (/^(https?:|mailto:)/i.test(normalized)) el.setAttribute("href", normalized);
          else el.removeAttribute("href");
        } catch { el.removeAttribute("href"); }
      }
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }
    if (el.tagName === "IMG") {
      const src = el.getAttribute("src") || el.getAttribute("data-src") || el.getAttribute("data-original");
      if (src) {
        try { el.setAttribute("src", new URL(src, url).href); } catch { el.removeAttribute("src"); }
      }
      el.removeAttribute("srcset");
      el.removeAttribute("loading");
    }
    Array.from(el.attributes).forEach((attr) => {
      const name = attr.name.toLowerCase();
      if (!["href", "src", "alt", "title", "width", "height", "colspan", "rowspan"].includes(name)) el.removeAttribute(attr.name);
      if (name.startsWith("on")) el.removeAttribute(attr.name);
    });
    if (!ALLOWED_TAGS.has(el.tagName) && !["HTML", "BODY"].includes(el.tagName)) {
      el.replaceWith(...Array.from(el.childNodes));
    }
  });

  const images = Array.from(clone.querySelectorAll("img[src]")).slice(0, 30);
  await Promise.all(images.map(async (img) => {
    const src = img.getAttribute("src");
    if (!src || !/^https?:\/\//i.test(src)) return;
    try {
      const response = await fetch(src, { credentials: "omit" });
      if (!response.ok) return;
      const blob = await response.blob();
      if (!blob.type.startsWith("image/") || blob.size > 3 * 1024 * 1024) return;
      const dataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => resolve("");
        reader.readAsDataURL(blob);
      });
      if (dataUrl) img.setAttribute("src", dataUrl);
    } catch { /* leave remote url */ }
  }));

  const bodyHtml = clone.innerHTML.slice(0, 500000);
  const text = (clone.innerText || clone.textContent || "").replace(/\s+/g, " ").trim().slice(0, 20000);
  if (text.length < 80) throw new Error("正文内容过短，未生成快照");

  const doc = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.8;max-width:760px;margin:0 auto;padding:24px;color:#222;background:#fff}img{max-width:100%;height:auto}a{color:#b45309}p,li,blockquote{font-size:16px}pre{overflow:auto;background:#f5f5f4;padding:12px;border-radius:6px}h1,h2,h3{line-height:1.4}</style></head><body><h1>${escapeHtml(title)}</h1><p style="color:#888;font-size:13px">${escapeHtml(url)}</p>${bodyHtml}</body></html>`;
  return { html: doc, title, url, summary: String(meta).slice(0, 500) };

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }
}

async function collectSnapshot(tabId) {
  const results = await chrome.scripting.executeScript({ target: { tabId }, func: extractArticleSnapshot });
  const page = results && results[0] && results[0].result;
  if (!page) throw new Error("无法读取当前页面，请刷新后重试");
  return page;
}

async function printPageToPdf(tabId) {
  if (!chrome.debugger || typeof chrome.debugger.attach !== "function") {
    throw new Error("当前扩展未获得调试权限，请在 chrome://extensions 移除扩展后重新加载，再试一次");
  }
  let attached = false;
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
    attached = true;
    await chrome.debugger.sendCommand({ tabId }, "Page.enable");
    const result = await chrome.debugger.sendCommand({ tabId }, "Page.printToPDF", {
      landscape: false, displayHeaderFooter: false, printBackground: true, scale: 1,
      paperWidth: 8.27, paperHeight: 11.69,
      marginTop: 0.2, marginBottom: 0.2, marginLeft: 0.2, marginRight: 0.2,
      preferCSSPageSize: false,
    });
    if (!result || !result.data) throw new Error("浏览器没有返回 PDF 内容");
    return result.data;
  } catch (error) {
    const message = String((error && error.message) || error || "");
    if (/another client|already attached|debugger/i.test(message)) {
      throw new Error("请先关闭该标签页的开发者工具后重试");
    }
    throw new Error(message || "生成 PDF 失败");
  } finally {
    if (attached) {
      try { await chrome.debugger.detach({ tabId }); } catch { /* tab closed */ }
    }
  }
}

async function clipScreenshot() {
  clearStatus();
  try {
    const response = await chrome.runtime.sendMessage({ type: "foxnest-start-selection" });
    if (!response || !response.ok) {
      setStatus(`启动失败：${(response && response.error) || "未知错误"}`, false);
      return;
    }
    setStatus("请在页面上拖拽框选要保存的区域…", true);
    window.setTimeout(() => window.close(), 400);
  } catch (error) {
    setStatus((error && error.message) || String(error), false);
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message && message.type === "foxnest-selection-result") {
    if (typeof message.message === "string") setStatus(message.message, Boolean(message.ok));
  }
});

async function clip(mode) {
  clearStatus();
  setBusy(true);
  try {
    const page = await collectActiveTab(mode);
    const payload = buildPayload(page);
    const response = await chrome.runtime.sendMessage({ type: "foxnest-clip", payload });
    if (response && response.ok) setStatus("已保存到 Foxnest，去「收藏」页查看", true);
    else setStatus(`保存失败：${(response && response.error) || "未知错误"}`, false);
  } catch (error) {
    setStatus((error && error.message) || String(error), false);
  } finally {
    setBusy(false);
  }
}

async function clipPdf() {
  clearStatus();
  setBusy(true);
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) throw new Error("没有可用的浏览器标签页");
    if (/^chrome:/.test(tab.url || "")) throw new Error("浏览器内部页面不支持导出 PDF");
    const page = await collectActiveTab("page");
    setStatus("正在生成 PDF…", true);
    const dataBase64 = await printPageToPdf(tab.id);
    setStatus("正在保存到 Foxnest…", true);
    const response = await chrome.runtime.sendMessage({
      type: "foxnest-pdf",
      dataBase64,
      payload: {
        title: page.title.slice(0, 200), url: page.url, summary: page.summary,
        tags: ["Chrome 剪藏", "PDF"], source: "chrome",
      },
    });
    if (response && response.ok) setStatus("PDF 已保存到 Foxnest，断网也可查看", true);
    else setStatus(`保存失败：${(response && response.error) || "未知错误"}`, false);
  } catch (error) {
    setStatus((error && error.message) || String(error), false);
  } finally {
    setBusy(false);
  }
}

async function clipSnapshot() {
  clearStatus();
  setBusy(true);
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) throw new Error("没有可用的浏览器标签页");
    if (/^chrome:/.test(tab.url || "")) throw new Error("浏览器内部页面不支持正文快照");
    setStatus("正在提取正文并内嵌图片…", true);
    const page = await collectSnapshot(tab.id);
    setStatus("正在保存到 Foxnest…", true);
    const response = await chrome.runtime.sendMessage({
      type: "foxnest-html",
      html: page.html,
      payload: {
        title: page.title.slice(0, 200), url: page.url, summary: page.summary,
        tags: ["Chrome 剪藏", "正文快照"], source: "chrome",
      },
    });
    if (response && response.ok) setStatus("正文快照已保存，断网也可阅读", true);
    else setStatus(`保存失败：${(response && response.error) || "未知错误"}`, false);
  } catch (error) {
    setStatus((error && error.message) || String(error), false);
  } finally {
    setBusy(false);
  }
}

actionButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const mode = button.dataset.mode;
    if (mode === "screenshot") void clipScreenshot();
    else if (mode === "pdf") void clipPdf();
    else if (mode === "snapshot") void clipSnapshot();
    else void clip(mode);
  });
});

// Probe the native host on open so users see a clear message if it is missing.
void chrome.runtime.sendMessage({ type: "foxnest-health" }).then((response) => {
  if (!response || !response.ok) {
    setStatus(response?.error || "未连接 Foxnest 桌面端，请先在设置里安装浏览器剪藏", false);
  }
}).catch(() => {
  setStatus("未连接 Foxnest 桌面端，请先在设置里安装浏览器剪藏", false);
});
