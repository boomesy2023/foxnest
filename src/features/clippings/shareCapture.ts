import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../../lib/db";
import type { ClippingKind } from "../../types";
import { t } from "../../i18n";

/** Minimal handle returned to callers so they can stop the share poller. */
export interface ShareSubscription {
  unregister: () => void;
}

export interface ClippingDraft {
  kind: ClippingKind;
  title: string;
  url: string;
  summary: string;
  mediaPath: string;
  mimeType: string;
  source: string;
  /** Set when capturing a note from an article so "open original" works. */
  articleId?: string;
  /** Existing clipping id when the editor is opened to edit, not create. */
  editId?: string;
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
    case "image": return t("分享的图片");
    case "video": return t("分享的视频");
    case "note": return t("分享的文本");
    default: return t("分享的链接");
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
    articleId: "",
  };
}

/**
 * Poll the native plugin for Android share-sheet captures.
 *
 * We deliberately do NOT use addPluginListener here: the plugin's `share`
 * event is delivered through the plugin's own `register_listener` command,
 * which is gated by a `foxnest-audio:allow-register-listener` ACL permission
 * that was never granted. That call fails silently inside addPluginListener,
 * so the share event never reaches JS. `take_pending_share` is already
 * permitted and hands back the exact queued payload, so polling it is both
 * reliable and needs no ACL changes.
 *
 * The command is a cheap in-memory read on the native side and shares are
 * low-frequency, so a short initial burst plus a slow steady cadence keeps a
 * share visible within ~1s without meaningful overhead. Dedup by id in
 * deliver() prevents the same share opening the editor twice.
 */
export async function subscribeShare(
  onShare: (draft: ClippingDraft) => void,
): Promise<ShareSubscription | null> {
  if (!isTauri()) return null;

  let stopped = false;
  const deliver = (payload: SharePayload) => {
    if (!payload?.id || payload.id === lastShareId) return;
    lastShareId = payload.id;
    onShare(toDraft(payload));
  };
  const take = async () => {
    if (stopped) return;
    try {
      const payload = await invoke<SharePayload | null>("plugin:foxnest-audio|take_pending_share");
      if (payload) deliver(payload);
    } catch {
      // Plugin unavailable (e.g. non-Android) — stop polling to avoid noise.
      stopped = true;
    }
  };

  // Cold launches may queue the share before JS is ready; check immediately,
  // then a few times quickly (background media copy can finish slightly later),
  // then settle into a slow poll that stays live for the whole session.
  void take();
  for (const delay of [300, 800, 1600, 3000]) {
    window.setTimeout(() => { void take(); }, delay);
  }
  const timer = window.setInterval(() => { void take(); }, 1200);

  return {
    unregister() {
      stopped = true;
      window.clearInterval(timer);
    },
  };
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
    articleId: "",
  };
}
