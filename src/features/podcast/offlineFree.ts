import type { PodcastOfflineProvider } from "./offlineTypes";

export const provider: PodcastOfflineProvider = {
  available: false,
  resolvePlaybackUrl: async () => null,
  useOfflineState: () => ({ entries: [], totalBytes: 0, limitBytes: 0 }),
  PodcastDownloadButton: null,
  PodcastOfflinePanel: null,
};

export const {
  available,
  resolvePlaybackUrl,
  useOfflineState,
  PodcastDownloadButton,
  PodcastOfflinePanel,
} = provider;
