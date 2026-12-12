import { makeId } from "../../lib/utils";
import type { Clipping } from "../../types";

const CLIP_SCHEME = "foxnest://clip";
/** Long selections are truncated so the URL stays well within OS limits. */
const MAX_TEXT_LENGTH = 2000;

export interface ClipPayload {
  url: string;
  title: string;
  /** Text the user had selected on the page, if any. */
  text: string;
}

/** Parse a `foxnest://clip?url=…&title=…&text=…` link into its parts. */
export function parseClipDeepLink(raw: string): ClipPayload | null {
  if (typeof raw !== "string") return null;
  const match = /^foxnest:\/\/clip\/?\?(.*)$/i.exec(raw.trim());
  if (!match) return null;
  const params = new URLSearchParams(match[1]);
  const url = params.get("url")?.trim() ?? "";
  const title = params.get("title")?.trim() ?? "";
  const text = params.get("text")?.trim() ?? "";
  if (!url && !text) return null;
  return { url, title, text };
}

export function clippingFromDeepLink(payload: ClipPayload): Clipping {
  return {
    id: makeId("c_"),
    kind: "link",
    title: payload.title || payload.url || "未命名剪藏",
    url: payload.url,
    summary: payload.text,
    mediaPath: "",
    mimeType: "",
    tags: "[]",
    source: "bookmarklet",
    createdAt: Date.now(),
  };
}

/** Bookmarklet users drag to their bookmarks bar; no extension or bridge needed. */
export const BOOKMARKLET_SOURCE = `javascript:(function(){var u=location.href,t=document.title,s=window.getSelection?String(window.getSelection()).trim():'';var q='${CLIP_SCHEME}?url='+encodeURIComponent(u)+'&title='+encodeURIComponent(t);if(s)q+='&text='+encodeURIComponent(s.slice(0,${MAX_TEXT_LENGTH}));location.href=q;})();`;
