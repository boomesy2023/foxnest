/**
 * Anonymous daily usage heartbeat via WorkBuddy Cloud.
 *
 * Sends nothing but a random id, the local date, app version and platform.
 * No article data, titles, URLs, notes or device identifiers ever leave the
 * device. The id is generated locally and can be reset at any time.
 *
 * Writes go to the `anonymous_heartbeats` table, which is insert-only: the
 * cloud RLS policy allows anonymous INSERT but grants no SELECT, so no caller
 * can read anyone's heartbeat rows.
 */

import { version as appVersion } from "../../../package.json";
import { cloud } from "../../lib/cloudClient";
import { getSetting, setSetting } from "./settingsRepo";
import { detectFeedbackPlatform } from "./feedback";

const ID_KEY = "usageStatsId";
const LAST_DATE_KEY = "usageStatsLastDate";
const ENABLED_KEY = "usageStatsEnabled";

export const HEARTBEAT_TABLE = "anonymous_heartbeats";

/** Local calendar date in YYYY-MM-DD (not UTC — matches the reader's day). */
export function localDateString(now: Date): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function shouldSendHeartbeat(lastDate: string | null, today: string): boolean {
  return lastDate !== today;
}

/** Generate a UUID v4 with a graceful fallback for older WebViews. */
export function generateId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface HeartbeatRow {
  device_id: string;
  day: string;
  app_version: string;
  platform: string;
}

export function buildRow(id: string, today: string, userAgent: string): HeartbeatRow {
  return {
    device_id: id,
    day: today,
    app_version: appVersion,
    platform: detectFeedbackPlatform(userAgent),
  };
}

/** Insert result shape from cloud.database — only `error` is inspected. */
export interface InsertResult {
  error: { code?: string; message?: string } | null;
}

export type HeartbeatInserter = (row: HeartbeatRow) => Promise<InsertResult>;

const cloudInsert: HeartbeatInserter = async (row) => {
  const { error } = await cloud.database.from(HEARTBEAT_TABLE).insert(row);
  return { error: error ? { code: String(error.code ?? ""), message: error.message } : null };
};

/**
 * Send today's heartbeat. All failures are swallowed — telemetry must never
 * surface an error or affect reading. lastDate is written only on success so a
 * failed send retries next launch. A duplicate (23505) counts as success.
 */
export async function sendDailyHeartbeat(
  now: Date = new Date(),
  insert: HeartbeatInserter = cloudInsert,
): Promise<void> {
  try {
    const enabled = (await getSetting(ENABLED_KEY)) !== "false";
    if (!enabled) return;

    const today = localDateString(now);
    const lastDate = await getSetting(LAST_DATE_KEY);
    if (!shouldSendHeartbeat(lastDate, today)) return;

    let id = await getSetting(ID_KEY);
    if (!id) {
      id = generateId();
      await setSetting(ID_KEY, id);
    }

    const userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent;
    const row = buildRow(id, today, userAgent);
    const result = await insert(row);
    if (result.error && result.error.code !== "23505") return;

    await setSetting(LAST_DATE_KEY, today);
  } catch {
    // Best effort only — never break the app for telemetry.
  }
}

/** Reset the anonymous identity. The next heartbeat uses a fresh random id. */
export async function resetUsageIdentity(): Promise<void> {
  await setSetting(ID_KEY, "");
  await setSetting(LAST_DATE_KEY, "");
}

export function readUsageId(): Promise<string | null> {
  return getSetting(ID_KEY);
}

export { ENABLED_KEY, ID_KEY, LAST_DATE_KEY };
