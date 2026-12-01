import { Channel, invoke } from "@tauri-apps/api/core";

export interface UpdatePlatformInfo {
  supported: boolean;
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

export type AndroidUpdateEvent =
  | { event: "started"; data: { contentLength: number } }
  | { event: "progress"; data: { downloaded: number; contentLength: number } }
  | { event: "finished" };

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
