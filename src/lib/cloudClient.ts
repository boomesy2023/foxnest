/**
 * WorkBuddy Cloud client for Foxnest.
 *
 * publicConfig values are safe to ship in front-end code: endpoint is the
 * app's release domain, publishableKey identifies the app and carries no
 * permissions by itself (the server enforces the exact Origin match).
 *
 * On desktop/Android the WebView CSP forbids fetch() to external origins, so
 * we inject a custom fetch that routes requests through the existing Rust
 * post_json command (reqwest, no browser Origin header — the data plane accepts
 * anonymous writes from it, verified). On Web the native fetch is used.
 */

import { createWorkBuddyCloud } from "@tencent-ai/workbuddy-cloud-sdk";
import { isTauri, postJson } from "./db";

export const CLOUD_ENDPOINT = "https://foxnest-reader.app.workbuddy.host";
export const CLOUD_PUBLISHABLE_KEY =
  "wbpk_gp4EGj5qK9ClCTgC7Eemt6_MaD3Y8FTIf4PFeA9nNKnU6o8k2gDfD8i";

/** Collect headers from a Request/RequestInit into a plain record. */
function toHeaderRecord(input: RequestInfo | URL, init?: RequestInit): Record<string, string> {
  const headers = new Headers(init?.headers);
  if (input instanceof Request) {
    input.headers.forEach((value, key) => {
      if (!headers.has(key)) headers.set(key, value);
    });
  }
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

/**
 * Custom fetch for the SDK. Only POST is needed by the heartbeat insert; Tauri
 * routes it through Rust to bypass CSP, Web uses native fetch. Other methods
 * fall back to native fetch (works on Web; unused on desktop).
 */
function createCloudFetch(): typeof globalThis.fetch {
  const nativeFetch = globalThis.fetch.bind(globalThis);
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!isTauri()) return nativeFetch(input, init);

    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method !== "POST") {
      // Heartbeat only inserts; no other cloud calls are made from desktop.
      return nativeFetch(input, init);
    }

    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers = toHeaderRecord(input, init);
    const bodyText = typeof init?.body === "string" ? init.body : "";
    const result = await postJson(url, JSON.parse(bodyText || "{}"), headers, 10);
    return new Response(result.body, {
      status: result.status,
      headers: { "Content-Type": "application/json" },
    });
  };
}

/** Minimal typed schema for the tables Foxnest touches in the cloud. */
interface FoxnestDatabase {
  public: {
    Tables: {
      anonymous_heartbeats: {
        Row: {
          device_id: string;
          day: string;
          app_version: string | null;
          platform: string | null;
          created_at: string;
        };
        Insert: {
          device_id: string;
          day: string;
          app_version?: string | null;
          platform?: string | null;
        };
        Update: Record<string, unknown>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
  };
}

export const cloud = createWorkBuddyCloud<FoxnestDatabase>({
  endpoint: CLOUD_ENDPOINT,
  publishableKey: CLOUD_PUBLISHABLE_KEY,
  fetch: createCloudFetch(),
});
