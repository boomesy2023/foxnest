import { Channel, invoke } from "@tauri-apps/api/core";
import { t } from "../i18n";

type PluginUpdate = Awaited<ReturnType<typeof import("@tauri-apps/plugin-updater").check>>;

export interface UpdatePlatformInfo {
  supported: boolean;
  platform: "android" | "desktop" | "unsupported";
  currentVersion: string;
}

export interface AndroidUpdateInfo {
  version: string;
  versionCode: number;
  notes: string;
  pubDate: string;
  size: number;
  sha256: string;
}

export interface DesktopUpdateInfo {
  version: string;
  notes: string;
  pubDate?: string;
  currentVersion: string;
}

export type UpdateInfo = AndroidUpdateInfo | DesktopUpdateInfo;

export type AndroidUpdateEvent =
  | { event: "started"; data: { contentLength: number } }
  | { event: "progress"; data: { downloaded: number; contentLength: number } }
  | { event: "finished" };

export type DesktopUpdateEvent =
  | { event: "started"; data: { downloaded: number; contentLength: number } }
  | { event: "progress"; data: { downloaded: number; contentLength: number } }
  | { event: "finished" };

export type UpdateEvent = AndroidUpdateEvent | DesktopUpdateEvent;

export interface AndroidInstallResult {
  status: "permission_requested" | "installer_opened";
}

export function getUpdatePlatformInfo(): Promise<UpdatePlatformInfo> {
  return invoke("get_update_platform_info");
}

export function checkAndroidUpdate(): Promise<AndroidUpdateInfo | null> {
  return invoke("check_android_update");
}

export function installAndroidUpdate(
  onEvent: (event: AndroidUpdateEvent) => void,
): Promise<AndroidInstallResult> {
  const channel = new Channel<AndroidUpdateEvent>();
  channel.onmessage = onEvent;
  return invoke("install_android_update", { onEvent: channel });
}

let pendingDesktopUpdate: PluginUpdate | null = null;

/**
 * Error text patterns emitted by tauri-plugin-updater and the Tauri runtime.
 * Order matters in describeUpdateError: "no update" must precede "network",
 * because an HTTP 404 message also contains "request"/"fetch" context.
 */
const UPDATE_ERROR_PATTERNS = {
  noUpdate: [
    /\b404\b/i,
    /not found/i,
    /release\s*not\s*found/i,
    /could not fetch a valid release json/i,
    /no release (json|asset|found)/i,
  ],
  signature: [/signature/i, /pubkey/i, /minisign/i, /verif(y|ication)/i],
  permission: [/permission denied/i, /not allowed/i, /\bacl\b/i],
  network: [
    /timeout|timed out/i,
    /network/i,
    /dns/i,
    /connect(ion)?/i,
    /fetch/i,
    /request/i,
    /tls|ssl/i,
    /proxy/i,
  ],
} as const;

function errorText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let i = 0; i < 5 && current != null; i += 1) {
    parts.push(current instanceof Error ? current.message : String(current));
    current = current instanceof Error ? (current as Error & { cause?: unknown }).cause : undefined;
  }
  return parts.join(" | ");
}

function matchesAny(text: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

/** The updater plugin reports a missing latest.json with ReleaseNotFound ("Could not fetch a valid release JSON..."). */
export function isNoDesktopUpdateError(error: unknown): boolean {
  return matchesAny(errorText(error), UPDATE_ERROR_PATTERNS.noUpdate);
}

/** Check GitHub Releases through the official Tauri updater (desktop only). */
export async function checkDesktopUpdate(): Promise<DesktopUpdateInfo | null> {
  const { check } = await import("@tauri-apps/plugin-updater");
  if (pendingDesktopUpdate) {
    await pendingDesktopUpdate.close().catch(() => undefined);
    pendingDesktopUpdate = null;
  }
  let update: PluginUpdate;
  try {
    update = await check({ timeout: 30_000 });
  } catch (error) {
    // Before the first signed desktop release publishes latest.json, the
    // endpoint returns 404 and the plugin surfaces Error::ReleaseNotFound.
    // Treat either form as "no update" rather than an error.
    if (isNoDesktopUpdateError(error)) return null;
    throw error;
  }
  if (!update) return null;
  pendingDesktopUpdate = update;
  return {
    version: update.version,
    notes: update.body ?? "",
    pubDate: update.date,
    currentVersion: update.currentVersion,
  };
}

/** Download, verify and install the checked desktop update, then relaunch. */
export async function installDesktopUpdate(
  onEvent: (event: DesktopUpdateEvent) => void,
): Promise<void> {
  const update = pendingDesktopUpdate;
  if (!update) throw new Error(t("请先检查更新"));
  let downloaded = 0;
  let contentLength = 0;
  try {
    await update.downloadAndInstall(
      (event) => {
        if (event.event === "Started") {
          contentLength = event.data.contentLength ?? 0;
          onEvent({ event: "started", data: { downloaded: 0, contentLength } });
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          onEvent({ event: "progress", data: { downloaded, contentLength } });
        } else {
          onEvent({ event: "finished" });
        }
      },
      { restartAfterInstall: true },
    );
  } finally {
    pendingDesktopUpdate = null;
  }
  // Windows exits automatically when the installer starts; macOS needs a relaunch.
  if (/Macintosh|Linux/i.test(navigator.userAgent)) {
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  }
}

/** Translate raw updater-plugin errors into actionable Chinese messages. */
export function describeUpdateError(error: unknown): string {
  const raw = errorText(error);
  if (matchesAny(raw, UPDATE_ERROR_PATTERNS.noUpdate)) return t("当前已是最新版本");
  if (matchesAny(raw, UPDATE_ERROR_PATTERNS.signature)) return t("更新包签名校验失败，请稍后重试");
  if (matchesAny(raw, UPDATE_ERROR_PATTERNS.permission)) return t("更新权限不足，请重启应用后重试");
  if (matchesAny(raw, UPDATE_ERROR_PATTERNS.network)) {
    return t("检查更新失败，请检查网络后重试");
  }
  return raw || t("更新失败，请稍后重试");
}
