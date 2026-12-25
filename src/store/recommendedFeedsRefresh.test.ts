import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RecommendedFeed } from "../features/feeds/recommendedFeeds";

const mocks = vi.hoisted(() => ({
  bundled: [
    { title: "内置源", url: "https://example.com/builtin.xml", category: "科技", description: "内置" },
  ],
  remote: [
    { title: "远端源", url: "https://example.com/remote.xml", category: "开发", description: "远端" },
  ],
  loadCachedRecommendedFeeds: vi.fn(),
  fetchRemoteRecommendedFeeds: vi.fn(),
  saveCachedRecommendedFeeds: vi.fn(),
  isCacheFresh: vi.fn(),
}));

vi.mock("../features/feeds/recommendedFeeds", () => ({
  BUNDLED_RECOMMENDED_FEEDS: mocks.bundled,
  loadCachedRecommendedFeeds: mocks.loadCachedRecommendedFeeds,
  fetchRemoteRecommendedFeeds: mocks.fetchRemoteRecommendedFeeds,
  saveCachedRecommendedFeeds: mocks.saveCachedRecommendedFeeds,
  isCacheFresh: mocks.isCacheFresh,
}));

import { useAppStore } from "./useAppStore";

const bundled = mocks.bundled as RecommendedFeed[];
const remote = mocks.remote as RecommendedFeed[];

describe("background recommended feeds refresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadCachedRecommendedFeeds.mockResolvedValue(null);
    mocks.fetchRemoteRecommendedFeeds.mockResolvedValue(null);
    mocks.saveCachedRecommendedFeeds.mockResolvedValue(undefined);
    mocks.isCacheFresh.mockReturnValue(false);
    useAppStore.setState({ recommendedFeeds: bundled });
  });

  it("resolves silently when the remote fetch fails and keeps the existing list", async () => {
    mocks.fetchRemoteRecommendedFeeds.mockRejectedValue(new Error("network down"));
    await expect(useAppStore.getState().loadRecommendedFeeds()).resolves.toBeUndefined();
    expect(useAppStore.getState().recommendedFeeds).toEqual(bundled);
  });

  it("resolves silently when reading the local cache throws", async () => {
    mocks.loadCachedRecommendedFeeds.mockRejectedValue(new Error("storage blocked"));
    await expect(useAppStore.getState().loadRecommendedFeeds()).resolves.toBeUndefined();
    expect(useAppStore.getState().recommendedFeeds).toEqual(bundled);
  });

  it("updates the list and writes the cache on success", async () => {
    mocks.fetchRemoteRecommendedFeeds.mockResolvedValue(remote);
    await useAppStore.getState().loadRecommendedFeeds();
    expect(useAppStore.getState().recommendedFeeds).toEqual(remote);
    expect(mocks.saveCachedRecommendedFeeds).toHaveBeenCalledWith(remote);
  });
});
