import type { ComponentType } from "react";
import type { PlayerEpisode } from "./types";

export type OfflineDownloadStatus = "downloading" | "done" | "failed";

export interface OfflineDownloadEntry {
  id: string;
  size: number;
  downloadedAt: number;
  status: OfflineDownloadStatus;
  /** 0..1 while downloading; 1 when done. */
  progress: number;
  error?: string;
  /** Source audio URL, kept so a failed entry can be retried from the panel. */
  audioUrl?: string;
}

export interface PodcastOfflineState {
  entries: OfflineDownloadEntry[];
  totalBytes: number;
  limitBytes: number;
}

export interface PodcastDownloadButtonProps {
  episode: PlayerEpisode;
  compact?: boolean;
}

export interface PodcastOfflinePanelProps {
  onClose?: () => void;
}

/** Contract shared by the inert free stub and the private Pro overlay. */
export interface PodcastOfflineProvider {
  available: boolean;
  /** Resolve a local playable URL for an episode, or null when not cached. */
  resolvePlaybackUrl: (id: string) => Promise<string | null>;
  useOfflineState: () => PodcastOfflineState;
  PodcastDownloadButton: ComponentType<PodcastDownloadButtonProps> | null;
  PodcastOfflinePanel: ComponentType<PodcastOfflinePanelProps> | null;
}
