import DOMPurify from "dompurify";
import { Readability } from "@mozilla/readability";
import { fetchUrl, isTauri } from "../../lib/db";
import { setArticleFullContent } from "./articleRepo";
import { classifyFullTextError, detectAntiBotPage, type FullTextErrorInfo } from "./fullTextErrors";
import type { Article } from "../../types";
import { t } from "../../i18n";

export { classifyFullTextError, detectAntiBotPage, type FullTextErrorCode, type FullTextErrorInfo } from "./fullTextErrors";

export interface FullTextResult {
  /** Plain text, kept for summaries and future full-text search. */
  text: string;
  /** Sanitized HTML preserving images and links, ready for controlled rendering. */
  html: string;
  status: "ok" | "empty" | "error";
  /** Where the returned content came from: the original page or the RSS feed. */
  source?: "web" | "rss";
  message?: string;
  error?: FullTextErrorInfo;
}

const ALLOWED_TAGS = [
  "p", "br", "h1", "h2", "h3", "h4", "h5", "h6",
  "strong", "b", "em", "i", "u", "s", "mark", "small", "sub", "sup",
  "ul", "ol", "li", "dl", "dt", "dd",
  "blockquote", "pre", "code", "hr",
  "a", "img", "figure", "figcaption", "picture", "source",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td",
  "div", "span",
];

const ALLOWED_ATTR = [
  "href", "src", "srcset", "alt", "title", "width", "height",
  "class", "id", "colspan", "rowspan", "loading", "target", "rel",
];

function failure(
  status: "empty" | "error",
  error: FullTextErrorInfo,
): FullTextResult {
  return { text: "", html: "", status, message: error.message, error };
}

/**
 * Fetch the original page and extract its readable content via Mozilla Readability.
 * HTML is sanitized with DOMPurify before it reaches the renderer: scripts,
 * event handlers, iframes and javascript: URLs are stripped.
 */
export async function fetchFullText(article: Article): Promise<FullTextResult> {
  const result = await fetchOriginalFullText(article);
  if (result.status === "ok") return result;
  return feedContentFallback(article) ?? result;
}

/** Fetch the original page and extract its readable content. */
async function fetchOriginalFullText(article: Article): Promise<FullTextResult> {
  if (!article.link) {
    return failure("error", {
      code: "no-link",
      message: t("该文章没有原文链接"),
      hint: t("仅可阅读订阅源提供的摘要。"),
      retryable: false,
    });
  }

  // The web build has no working full-text proxy (the old endpoint returns
  // 403). Fail fast with an actionable hint rather than hitting a dead URL.
  if (!isTauri()) {
    return failure("error", {
      code: "web-unsupported",
      message: t("网页版无法抓取全文"),
      hint: t("请用桌面或 Android 客户端打开，或直接跳转原文。"),
      retryable: false,
    });
  }

  try {
    const response = await fetchUrl(article.link, undefined, 120);
    if (response.status >= 400) {
      return failure("error", classifyFullTextError(`HTTP ${response.status}`, response.status));
    }
    if (detectAntiBotPage(response.body)) {
      return failure("error", classifyFullTextError("anti-bot challenge", 403));
    }
    if (!response.body || response.body.length < 200) {
      return failure("empty", {
        code: "empty",
        message: t("页面内容为空"),
        hint: t("源站没有返回可用正文，可稍后重试或打开原文阅读。"),
        retryable: true,
      });
    }

    const doc = new DOMParser().parseFromString(response.body, "text/html");
    // Readability flattens repeated collection items and drops most of their media.
    const collectionRoot = doc.querySelector("article .article-body");
    const parsed = collectionRoot && collectionRoot.querySelectorAll("[class*='PostBodyExtendItem']").length >= 2
      ? { content: collectionRoot.innerHTML, textContent: collectionRoot.textContent }
      : new Readability(doc).parse();
    if (!parsed || !parsed.textContent || parsed.textContent.trim().length < 80) {
      return failure("empty", {
        code: "empty",
        message: t("未能提取到正文"),
        hint: t("该站点可能依赖 JavaScript 渲染或需要登录，可打开原文阅读。"),
        retryable: true,
      });
    }

    const safeHtml = sanitizeHtml(parsed.content ?? "", article.link);
    const text = plainTextFromHtml(safeHtml) || parsed.textContent.trim();
    if (text.length < 40) {
      return failure("empty", {
        code: "empty",
        message: t("正文内容过短"),
        hint: t("抓取到的正文不完整，可重试或直接打开原文。"),
        retryable: true,
      });
    }
    return { text: text.slice(0, 100000), html: safeHtml, status: "ok", source: "web" };
  } catch (error) {
    return failure("error", classifyFullTextError(error));
  }
}

/** Use full HTML already delivered by the RSS feed when the original page is blocked. */
function feedContentFallback(article: Article): FullTextResult | null {
  if (!article.contentHtml.includes("feed-full-content")) return null;
  const text = plainTextFromHtml(article.contentHtml) || article.content.trim();
  if (text.length < 80) return null;
  return {
    text: text.slice(0, 100000),
    html: sanitizeHtml(article.contentHtml, article.link ?? ""),
    status: "ok",
    source: "rss",
  };
}

const SHARE_WIDGET_TEXT = /分享至|分享到微信|微信扫一扫|打开微信[“"']?扫一扫|点击屏幕右上角分享按钮|扫码分享|扫描二维码分享/;
const SHARE_QR_URL = /qrcode|qr_code|sns\/share/i;
const MAX_SHARE_BLOCK_LEN = 240;

/**
 * Remove WeChat/QR share panels that Readability often keeps as the first
 * "paragraph" of article containers (e.g. 36kr newsflashes).
 */
function isShareOnlyContainer(node: HTMLElement): boolean {
  const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
  if (!text || text.length > MAX_SHARE_BLOCK_LEN || !SHARE_WIDGET_TEXT.test(text)) return false;
  const bodyBlocks = Array.from(node.querySelectorAll<HTMLElement>("p, pre, li, h1, h2, h3, blockquote"));
  return !bodyBlocks.some((block) => {
    const t = (block.textContent ?? "").trim();
    return t.length > 20 && !SHARE_WIDGET_TEXT.test(t);
  });
}

function stripShareWidgets(root: HTMLElement): void {
  const candidates = Array.from(root.querySelectorAll<HTMLElement>("p, div, span, section, aside"));
  const removed = new Set<Node>();
  for (const el of candidates) {
    if (removed.has(el)) continue;
    if (!isShareOnlyContainer(el)) continue;
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();

    const hasQr = Array.from(el.querySelectorAll("img")).some((img) =>
      SHARE_QR_URL.test(img.getAttribute("src") ?? "") || /二维码|qr/i.test(img.getAttribute("alt") ?? ""),
    );
    const isShareWidget = hasQr || /打开微信|微信扫一扫|右上角分享按钮|扫码分享|扫描二维码分享/.test(text);
    if (!isShareWidget) continue;

    let target: HTMLElement = el;
    while (target.parentElement && target.parentElement !== root && isShareOnlyContainer(target.parentElement)) {
      target = target.parentElement;
    }
    removed.add(target);
    target.querySelectorAll("*").forEach((node) => removed.add(node));
    target.remove();
  }
}

/** Clean extracted HTML and normalize resource URLs against the article link. */
export function sanitizeHtml(rawHtml: string, baseUrl: string): string {
  const container = document.createElement("div");
  container.innerHTML = rawHtml;
  stripShareWidgets(container);

  // Resolve relative URLs before sanitizing so DOMPurify can validate them.
  for (const el of Array.from(container.querySelectorAll("a[href], img[src], source[src]"))) {
    const attr = el.tagName === "A" ? "href" : "src";
    const value = el.getAttribute(attr);
    if (!value) continue;
    const absolute = toAbsoluteUrl(value, baseUrl);
    if (absolute) el.setAttribute(attr, absolute);
    if (attr === "src") el.setAttribute("loading", "lazy");
    if (el.tagName === "A") {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }
  }

  const cleaned = DOMPurify.sanitize(container.innerHTML, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form", "input", "svg", "math"],
    FORBID_ATTR: ["onerror", "onload", "onclick", "style", "srcdoc"],
  });

  // Second pass: drop any unsafe URLs that survived in unexpected attributes.
  const finalHolder = document.createElement("div");
  finalHolder.innerHTML = cleaned;
  for (const el of Array.from(finalHolder.querySelectorAll("a, img, source"))) {
    for (const attr of ["href", "src", "srcset"]) {
      const value = el.getAttribute(attr);
      if (value && !isSafeUrl(value)) el.removeAttribute(attr);
    }
    // Re-apply after sanitization so these are guaranteed to survive.
    if (el.tagName === "A" && el.hasAttribute("href")) {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }
    if (el.tagName === "IMG") el.setAttribute("loading", "lazy");
  }
  return finalHolder.innerHTML.slice(0, 300000);
}

function toAbsoluteUrl(value: string, baseUrl: string): string | null {
  try {
    return new URL(value, baseUrl).href;
  } catch {
    return null;
  }
}

function isSafeUrl(value: string): boolean {
  const v = value.trim().toLowerCase();
  return v.startsWith("http://") || v.startsWith("https://") || v.startsWith("data:image/");
}

/** Derive plain text from the sanitized HTML for summary/search purposes. */
function plainTextFromHtml(html: string): string {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const blocks = holder.querySelectorAll("p, h1, h2, h3, li, blockquote, pre, figcaption, td");
  const parts: string[] = [];
  if (blocks.length > 0) {
    for (const block of blocks) {
      const text = (block.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text) parts.push(text);
    }
  } else {
    const text = (holder.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text) parts.push(text);
  }
  return parts.join("\n\n");
}

/** Persist both text and HTML (empty on failure still records the attempt). */
export async function cacheFullText(
  articleId: string,
  result: FullTextResult,
): Promise<void> {
  await setArticleFullContent(articleId, result.text, result.html, Date.now());
}
