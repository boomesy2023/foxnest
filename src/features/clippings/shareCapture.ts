import { addPluginListener, invoke, type PluginListener } from "@tauri-apps/api/core";
import { isTauri } from "../../lib/db";
import type { ClippingKind } from "../../types";

export interface ClippingDraft {
  kind: ClippingKind;
  title: string;
  url: string;
  summary: string;
  mediaPath: string;
  mimeType: string;
  source: string;
}

interface SharePayload {
  id?: string;
  kind?: string;
  title?: string;
  url?: string;
  summary?: string;
  mediaPath?: string;
  mimeType?: string;
  source?: string;
}

function normalizeKind(value: string | undefined): ClippingKind {
  if (value === "image" || value === "video" || value === "note") return value;
  return "link";
}

function defaultTitle(kind: ClippingKind): string {
  switch (kind) {
    case "image": return "分享的图片";
    case "video": return "分享的视频";
    case "note": return "分享的文本";
    default: return "分享的链接";
  }
}

let lastShareId = "";

function toDraft(payload: SharePayload): ClippingDraft {
  const kind = normalizeKind(payload.kind);
  return {
    kind,
    title: payload.title?.trim() || defaultTitle(kind),
    url: payload.url?.trim() || "",
    summary: payload.summary?.trim() || "",
    mediaPath: payload.mediaPath || "",
    mimeType: payload.mimeType || "",
    source: payload.source?.trim() || "share",
  };
}

/** Listen for Android share-sheet captures from the native plugin. */
export async function subscribeShare(
  onShare: (draft: ClippingDraft) => void,
): Promise<PluginListener | null> {
  if (!isTauri()) return null;
  let listener: PluginListener | null = null;
  const deliver = (payload: SharePayload) => {
    if (!payload.id || payload.id === lastShareId) return;
    lastShareId = payload.id;
    onShare(toDraft(payload));
  };
  try {
    listener = await addPluginListener<SharePayload>("foxnest-audio", "share", deliver);
    // The event may fire before the JS listener attaches on a cold launch.
    const pending = await invoke<SharePayload | null>("plugin:foxnest-audio|take_pending_share");
    if (pending) deliver(pending);
    return listener;
  } catch {
    listener?.unregister();
    return null;
  }
}

export function emptyClippingDraft(kind: ClippingKind = "link"): ClippingDraft {
  return {
    kind,
    title: "",
    url: "",
    summary: "",
    mediaPath: "",
    mimeType: "",
    source: "manual",
  };
}
