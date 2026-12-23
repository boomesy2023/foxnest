/** Sync contract reserved for a future end-to-end encrypted backend. */

export type SyncScope = "feeds" | "readingState" | "clippings";

/** Ciphertext-only record: the server must never see plaintext reading data. */
export interface EncryptedRecord {
  id: string;
  scope: SyncScope;
  ciphertext: string;
  updatedAt: number;
  deletedAt: number;
}

export interface SyncStatus {
  enabled: boolean;
  lastSyncedAt: number | null;
  scopes: readonly SyncScope[];
}

export interface SyncAdapter {
  readonly id: string;
  getStatus(): Promise<SyncStatus>;
  push?(records: EncryptedRecord[]): Promise<void>;
  pull?(since: number): Promise<EncryptedRecord[]>;
}
