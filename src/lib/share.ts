import { invoke, isTauri } from "@tauri-apps/api/core";
import { t } from "../i18n";

export interface ArticleShareData {
  title: string;
  text?: string;
  url: string;
}

export type ArticleShareResult = "shared" | "copied" | "cancelled" | "failed";

const APP_SITE_URL = "https://foxnest.ifox.dev/";

/** Plain share text: only the article's own title / excerpt / link. */
export function buildPlainShareText({ title, text, url }: ArticleShareData): string {
  return [title, text?.trim(), url].filter(Boolean).join("\n\n");
}

/**
 * Source-branded share text. The attribution line is placed BEFORE the URL on
 * purpose: chat apps turn a bare URL into a link preview and drop the text that
 * follows it, which would silently eat the source line.
 */
export function buildSourceShareText({ title, text, url }: ArticleShareData): string {
  const summary = text?.trim();
  return [
    title,
    summary,
    t("—— 来自 Foxnest 阅读器 · 本地优先的 RSS 与播客"),
    url ? t("原文：{v0}", { v0: url }) : "",
    t("下载 Foxnest：{v0}", { v0: APP_SITE_URL }),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function shareArticle({ title, text, url }: ArticleShareData): Promise<ArticleShareResult> {
  const shareText = buildPlainShareText({ title, text, url });

  if (isTauri()) {
    try {
      await invoke("share_text", { text: shareText });
      return "shared";
    } catch {
      // Desktop falls through to Web Share or clipboard; mobile uses the native sheet.
    }
  }

  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title, ...(text?.trim() ? { text: text.trim() } : {}), url });
      return "shared";
    } catch (error) {
      if ((error as { name?: string } | null)?.name === "AbortError") return "cancelled";
    }
  }

  try {
    return (await copyText(shareText)) ? "copied" : "failed";
  } catch {
    return "failed";
  }
}

/**
 * Share text that visibly carries the Foxnest brand.
 *
 * The source line MUST come before any URL: chat apps (WeChat in particular)
 * turn a bare URL into a link preview and drop the text that follows it, which
 * would silently eat the source attribution. We also pass the whole thing as
 * plain `text` (no separate `url` field) so nothing is turned into a preview.
 */
export async function shareArticleWithSource({ title, text, url }: ArticleShareData): Promise<ArticleShareResult> {
  const shareText = buildSourceShareText({ title, text, url });

  if (isTauri()) {
    try {
      await invoke("share_text", { text: shareText });
      return "shared";
    } catch {
      // Fall through to Web Share / clipboard.
    }
  }

  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title, text: shareText });
      return "shared";
    } catch (error) {
      if ((error as { name?: string } | null)?.name === "AbortError") return "cancelled";
    }
  }

  try {
    return (await copyText(shareText)) ? "copied" : "failed";
  } catch {
    return "failed";
  }
}

/** Convert a data URL to raw bytes for binary file writes. */
function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mimeType: string } {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl);
  if (!match) throw new Error("Invalid data URL");
  const mimeType = match[1];
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { bytes, mimeType };
}

/** Save a PNG data URL to a file (native dialog on desktop, download in browser). */
export async function saveImage(dataUrl: string, defaultName: string): Promise<"saved" | "cancelled" | "failed"> {
  const { bytes } = dataUrlToBytes(dataUrl);
  if (isTauri()) {
    try {
      const [{ save }, { writeFile }] = await Promise.all([
        import("@tauri-apps/plugin-dialog"),
        import("@tauri-apps/plugin-fs"),
      ]);
      const path = await save({
        defaultPath: defaultName,
        filters: [{ name: t("图片"), extensions: ["png"] }],
      });
      if (!path) return "cancelled";
      await writeFile(path, bytes);
      return "saved";
    } catch {
      return "failed";
    }
  }
  try {
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = defaultName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    return "saved";
  } catch {
    return "failed";
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Clipboard API can be unavailable; fall back to the selection command.
  }
  return copyWithSelection(text);
}

function copyWithSelection(text: string): boolean {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  return copied;
}
