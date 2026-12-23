import { noopSyncAdapter } from "./noopSync";
import type { SyncAdapter } from "./syncTypes";

/** Single swap point for plugging in an E2EE sync backend later. */
export const activeSyncAdapter: SyncAdapter = noopSyncAdapter;
