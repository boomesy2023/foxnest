import bundledRecommendedFeeds from "../../data/recommendedFeeds.json";
import { fetchUrl } from "../../lib/db";
import { getSetting, setSetting } from "../settings/settingsRepo";

export const FEED_CATEGORIES = ["科技", "开发", "设计", "科学", "新闻", "播客"] as const;
export type FeedCategory = (typeof FEED_CATEGORIES)[number];

export interface RecommendedFeed {
  title: string;
  url: string;
  category: FeedCategory;
  description: string;
}

/**
 * Sources are tried in order. GitHub is first because it is the live source of
 * truth: a push there is visible at once, no site republish needed. The hosted
 * copy is only refreshed when the site is republished, so it now serves as a
 * fast mainland-China fallback; jsDelivr is the last resort.
 */
const REMOTE_SOURCES = {
  githubApi:
    "https://api.github.com/repos/boomesy2023/foxnest/contents/src/data/recommendedFeeds.json",
  workbuddy:
    "https://foxnest-reader.app.workbuddy.host/recommendedFeeds.json?sharecode=J47IRRWZLB",
  jsDelivr:
    "https://cdn.jsdelivr.net/gh/boomesy2023/foxnest@main/src/data/recommendedFeeds.json",
} as const;

const CACHE_KEY = "recommendedFeedsCache";

/** 0 = always refresh on startup while still showing cached data first. */
export const RECOMMENDED_FEEDS_TTL_MS = 0;

export interface RecommendedFeedsCache {
  feeds: RecommendedFeed[];
  fetchedAt: number;
}

/** Read the locally cached list. Invalid or corrupt data is treated as no cache. */
export async function loadCachedRecommendedFeeds(): Promise<RecommendedFeedsCache | null> {
  try {
    const raw = await getSetting(CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.fetchedAt !== "number" || !Number.isFinite(record.fetchedAt)) return null;
    const feeds = parseRecommendedFeeds(record.feeds);
    if (!feeds) return null;
    return { feeds, fetchedAt: record.fetchedAt };
  } catch {
    return null;
  }
}

/** Persist the last successfully fetched list for instant first paint. */
export async function saveCachedRecommendedFeeds(feeds: RecommendedFeed[]): Promise<void> {
  const cache: RecommendedFeedsCache = { feeds, fetchedAt: Date.now() };
  await setSetting(CACHE_KEY, JSON.stringify(cache));
}

/** Whether the cache is still fresh enough to skip a network refresh. */
export function isCacheFresh(cache: RecommendedFeedsCache): boolean {
  return RECOMMENDED_FEEDS_TTL_MS > 0 && Date.now() - cache.fetchedAt < RECOMMENDED_FEEDS_TTL_MS;
}

export function parseRecommendedFeeds(value: unknown): RecommendedFeed[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 500) return null;

  const feeds: RecommendedFeed[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) return null;
    const record = entry as Record<string, unknown>;
    const { title, url, category, description } = record;
    if (typeof title !== "string" || !title.trim()) return null;
    if (typeof description !== "string") return null;
    if (typeof url !== "string" || !url.trim()) return null;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    } catch {
      return null;
    }
    if (typeof category !== "string" || !FEED_CATEGORIES.includes(category as FeedCategory)) return null;
    feeds.push({
      title: title.trim(),
      url: url.trim(),
      category: category as FeedCategory,
      description: description.trim(),
    });
  }
  return feeds;
}

/** Always valid: a malformed bundled file should fail loudly at development time. */
export const BUNDLED_RECOMMENDED_FEEDS: RecommendedFeed[] = (() => {
  const parsed = parseRecommendedFeeds(bundledRecommendedFeeds);
  if (!parsed) throw new Error("内置推荐订阅源清单格式无效");
  return parsed;
})();

/** Decode the base64 `content` field returned by the GitHub contents API. */
function decodeBase64Utf8(base64: string): string {
  const normalized = base64.replace(/\s/g, "");
  const binary = atob(normalized);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder("utf-8").decode(bytes);
}

async function fetchJson(url: string, timeoutSecs: number): Promise<unknown | null> {
  try {
    const response = await fetchUrl(url, { Accept: "application/json" }, timeoutSecs);
    if (response.status !== 200) return null;
    return JSON.parse(response.body);
  } catch {
    return null;
  }
}

/** Fetch the remote list. Returns null on any network/validation error so the caller keeps its fallback. */
export async function fetchRemoteRecommendedFeeds(): Promise<RecommendedFeed[] | null> {
  // 1. GitHub contents API — the live source of truth. A push to main shows up
  // here immediately, without waiting for a site republish.
  const apiPayload = await fetchJson(REMOTE_SOURCES.githubApi, 12);
  if (apiPayload && typeof apiPayload === "object" && "content" in apiPayload) {
    const content = (apiPayload as { content?: unknown }).content;
    if (typeof content === "string") {
      try {
        const feeds = parseRecommendedFeeds(JSON.parse(decodeBase64Utf8(content)));
        if (feeds) return feeds;
      } catch {
        // Malformed base64/JSON — fall through to the next source.
      }
    }
  }

  // 2. WorkBuddy-hosted copy — fast in mainland China, but only as fresh as the
  // last site publish.
  const hostedPayload = await fetchJson(REMOTE_SOURCES.workbuddy, 12);
  if (hostedPayload) {
    const feeds = parseRecommendedFeeds(hostedPayload);
    if (feeds) return feeds;
  }

  // 3. jsDelivr mirror — last resort; slow in mainland China, short timeout.
  const cdnPayload = await fetchJson(REMOTE_SOURCES.jsDelivr, 8);
  if (cdnPayload) {
    const feeds = parseRecommendedFeeds(cdnPayload);
    if (feeds) return feeds;
  }

  return null;
}
