import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "./db";
import type { Clipping, ClippingKind } from "../types";

export interface BridgeStatus {
  enabled: boolean;
  port: number;
  token: string;
}

interface BridgeClipPayload {
  id: string;
  kind: string;
  title: string;
  url: string;
  summary: string;
  tags: string[];
  source: string;
  mediaPath?: string;
  mimeType?: string;
}

function assertTauri(): void {
  if (!isTauri()) throw new Error("浏览器模式不支持本地剪藏桥接");
}

export async function getBridgeStatus(): Promise<BridgeStatus> {
  assertTauri();
  return invoke<BridgeStatus>("get_clip_bridge_status");
}

export async function startBridge(): Promise<BridgeStatus> {
  assertTauri();
  return invoke<BridgeStatus>("start_clip_bridge");
}

export async function stopBridge(): Promise<BridgeStatus> {
  assertTauri();
  return invoke<BridgeStatus>("stop_clip_bridge");
}

/** Remove a local clipping attachment created by the bridge. */
export async function deleteClippingFile(path: string): Promise<void> {
  assertTauri();
  await invoke("delete_clipping_file", { path });
}

/** Subscribe to clips sent by the Chrome extension through the local bridge. */
export async function subscribeBridgeClip(
  onClip: (clipping: Clipping) => void,
): Promise<(() => void) | null> {
  if (!isTauri()) return null;
  return listen<BridgeClipPayload>("clip-bridge-item", (event) => {
    const payload = event.payload;
    const kind: ClippingKind = (
      ["link", "image", "video", "note", "pdf", "html"] as const
    ).includes(payload.kind as ClippingKind)
      ? (payload.kind as ClippingKind)
      : "note";
    onClip({
      id: payload.id || `clip-${Date.now()}`,
      kind,
      title: payload.title.trim() || "未命名剪藏",
      url: payload.url.trim(),
      summary: payload.summary.trim(),
      mediaPath: payload.mediaPath || "",
      mimeType: payload.mimeType || "",
      tags: JSON.stringify((payload.tags ?? []).filter(Boolean).slice(0, 12)),
      source: payload.source.trim() || "chrome",
      createdAt: Date.now(),
    });
  });
}
