import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./db";
import { t } from "../i18n";

/** Remove a locally stored clipping attachment (PDF, HTML, screenshot). */
export async function deleteClippingFile(path: string): Promise<void> {
  if (!isTauri()) return;
  await invoke("delete_clipping_file", { path });
}

export type ManualMediaKind = "image" | "video" | "pdf" | "html";

interface SaveResult {
  path: string;
  mime_type: string;
}

const FILTERS: Record<ManualMediaKind, { name: string; extensions: string[] }[]> = {
  image: [{ name: t("图片"), extensions: ["png", "jpg", "jpeg", "gif", "webp"] }],
  video: [{ name: t("视频"), extensions: ["mp4", "mov", "webm"] }],
  pdf: [{ name: "PDF", extensions: ["pdf"] }],
  html: [{ name: t("网页 / 文本"), extensions: ["html", "htm", "txt", "md"] }],
};

/**
 * Let the user pick a local file and copy it into the app sandbox. Returns
 * null on cancel (or on Web, where sandbox storage is unavailable). The path is
 * safe to store as Clipping.mediaPath and works with the existing preview,
 * open and delete helpers.
 */
export async function pickAndSaveClippingFile(
  kind: ManualMediaKind,
): Promise<{ mediaPath: string; mimeType: string } | null> {
  if (!isTauri()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const path = await open({ multiple: false, filters: FILTERS[kind] });
  if (typeof path !== "string") return null;
  const result = await invoke<SaveResult>("save_clipping_file", { sourcePath: path });
  return { mediaPath: result.path, mimeType: result.mime_type };
}
