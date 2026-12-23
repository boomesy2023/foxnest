import type { SyncAdapter, SyncStatus } from "./syncTypes";

/** Default: no server, no upload, no network calls. */
export const noopSyncAdapter: SyncAdapter = {
  id: "noop",
  async getStatus(): Promise<SyncStatus> {
    return { enabled: false, lastSyncedAt: null, scopes: [] };
  },
};
