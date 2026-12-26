import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchUrl } from "../../lib/db";
import { getSetting, setSetting } from "../settings/settingsRepo";
import {
  fetchRemoteRecommendedFeeds,
  isCacheFresh,
  loadCachedRecommendedFeeds,
  parseRecommendedFeeds,
  saveCachedRecommendedFeeds,
  type RecommendedFeed,
} from "./recommendedFeeds";

vi.mock("../../lib/db", () => ({ fetchUrl: vi.fn() }));
vi.mock("../settings/settingsRepo", () => ({ getSetting: vi.fn(), setSetting: vi.fn() }));

const mockedFetchUrl = vi.mocked(fetchUrl);
const mockedGetSetting = vi.mocked(getSetting);
const mockedSetSetting = vi.mocked(setSetting);

beforeEach(() => {
  vi.clearAllMocks();
  mockedFetchUrl.mockResolvedValue({ body: "", status: 404 });
  mockedGetSetting.mockResolvedValue(null);
  mockedSetSetting.mockResolvedValue(undefined);
});

const githubPayload = (feeds: unknown[]) => {
  const bytes = new TextEncoder().encode(JSON.stringify(feeds));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { content: btoa(binary) };
};

const valid: RecommendedFeed = {
  title: "一条有效源",
  url: "https://example.com/feed.xml",
  category: "科技",
  description: "说明",
};

describe("parseRecommendedFeeds", () => {
  it("accepts a valid list and trims string fields", () => {
    const result = parseRecommendedFeeds([
      { ...valid, title: "  一条有效源  ", url: "  https://example.com/feed.xml  ", description: "  说明  " },
    ]);
    expect(result).toEqual([valid]);
  });

  it("rejects non-array, empty and oversized lists", () => {
    expect(parseRecommendedFeeds(null)).toBeNull();
    expect(parseRecommendedFeeds({})).toBeNull();
    expect(parseRecommendedFeeds([])).toBeNull();
    expect(parseRecommendedFeeds(Array.from({ length: 501 }, () => valid))).toBeNull();
  });

  it("rejects entries with missing or blank title", () => {
    expect(parseRecommendedFeeds([{ ...valid, title: "" }])).toBeNull();
    expect(parseRecommendedFeeds([{ ...valid, title: "   " }])).toBeNull();
  });

  it("rejects non-string description", () => {
    expect(parseRecommendedFeeds([{ ...valid, description: 123 }])).toBeNull();
  });

  it("rejects invalid or non-http URLs", () => {
    expect(parseRecommendedFeeds([{ ...valid, url: "not-a-url" }])).toBeNull();
    expect(parseRecommendedFeeds([{ ...valid, url: "ftp://example.com/feed" }])).toBeNull();
    expect(parseRecommendedFeeds([{ ...valid, url: "javascript:alert(1)" }])).toBeNull();
  });

  it("rejects categories outside the allowlist", () => {
    expect(parseRecommendedFeeds([{ ...valid, category: "娱乐" }])).toBeNull();
  });

  it("accepts all six allowed categories", () => {
    const categories = ["科技", "开发", "设计", "科学", "新闻", "播客"];
    const list = categories.map((category, index) => ({
      ...valid,
      category,
      url: `https://example.com/feed-${index}.xml`,
    }));
    expect(parseRecommendedFeeds(list)).toHaveLength(6);
  });

  it("rejects the whole list if any single entry is bad", () => {
    expect(parseRecommendedFeeds([valid, { ...valid, category: "坏分类" }])).toBeNull();
  });
});

describe("cached recommended feeds", () => {
  it("loads a valid cached list with its timestamp", async () => {
    mockedGetSetting.mockResolvedValue(JSON.stringify({ feeds: [valid], fetchedAt: 1234 }));
    expect(await loadCachedRecommendedFeeds()).toEqual({ feeds: [valid], fetchedAt: 1234 });
  });

  it("returns null when nothing is cached", async () => {
    expect(await loadCachedRecommendedFeeds()).toBeNull();
  });

  it("falls back to no-cache for malformed JSON or invalid entries", async () => {
    mockedGetSetting.mockResolvedValue("{not json");
    expect(await loadCachedRecommendedFeeds()).toBeNull();
    mockedGetSetting.mockResolvedValue(JSON.stringify({ feeds: [{ ...valid, category: "坏分类" }], fetchedAt: 1 }));
    expect(await loadCachedRecommendedFeeds()).toBeNull();
    mockedGetSetting.mockResolvedValue(JSON.stringify({ feeds: [valid] }));
    expect(await loadCachedRecommendedFeeds()).toBeNull();
  });

  it("saves the list with a fresh timestamp", async () => {
    const before = Date.now();
    await saveCachedRecommendedFeeds([valid]);
    expect(mockedSetSetting).toHaveBeenCalledTimes(1);
    const [key, value] = mockedSetSetting.mock.calls[0];
    expect(key).toBe("recommendedFeedsCache");
    const saved = JSON.parse(value);
    expect(saved.feeds).toEqual([valid]);
    expect(saved.fetchedAt).toBeGreaterThanOrEqual(before);
  });

  it("treats a zero TTL as always stale", () => {
    expect(isCacheFresh({ feeds: [valid], fetchedAt: Date.now() })).toBe(false);
  });
});

describe("fetchRemoteRecommendedFeeds source order", () => {
  const other = { ...valid, title: "备用源" };

  it("tries GitHub first and returns its list without touching fallbacks", async () => {
    mockedFetchUrl.mockImplementation(async (url: string) => {
      if (url.includes("api.github.com")) return { status: 200, body: JSON.stringify(githubPayload([valid])) };
      return { status: 200, body: JSON.stringify([other]) };
    });
    expect(await fetchRemoteRecommendedFeeds()).toEqual([valid]);
    expect(mockedFetchUrl).toHaveBeenCalledTimes(1);
    expect(mockedFetchUrl.mock.calls[0][0]).toContain("api.github.com");
  });

  it("falls through to the hosted copy when GitHub is malformed", async () => {
    mockedFetchUrl.mockImplementation(async (url: string) => {
      if (url.includes("api.github.com")) return { status: 200, body: JSON.stringify({ content: "!!!" }) };
      if (url.includes("foxnest.ifox.dev")) return { status: 200, body: JSON.stringify([other]) };
      return { status: 200, body: JSON.stringify([valid]) };
    });
    expect(await fetchRemoteRecommendedFeeds()).toEqual([other]);
    expect(mockedFetchUrl).toHaveBeenCalledTimes(2);
  });

  it("falls through to jsDelivr when both earlier sources fail", async () => {
    mockedFetchUrl.mockImplementation(async (url: string) => {
      if (url.includes("api.github.com")) return { status: 403, body: "" };
      if (url.includes("foxnest.ifox.dev")) return { status: 500, body: "" };
      return { status: 200, body: JSON.stringify([other]) };
    });
    expect(await fetchRemoteRecommendedFeeds()).toEqual([other]);
    expect(mockedFetchUrl).toHaveBeenCalledTimes(3);
  });

  it("returns null when every source fails", async () => {
    expect(await fetchRemoteRecommendedFeeds()).toBeNull();
    expect(mockedFetchUrl).toHaveBeenCalledTimes(3);
  });
});
