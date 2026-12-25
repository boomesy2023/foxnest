import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Article } from "../types";

const mocks = vi.hoisted(() => ({
  getArticle: vi.fn(),
  setArticleRead: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../features/articles/articleRepo", () => ({
  getArticle: mocks.getArticle,
  listArticles: vi.fn().mockResolvedValue([]),
  setArticleRead: mocks.setArticleRead,
  setArticleReadingProgress: vi.fn().mockResolvedValue(undefined),
  setArticlesRead: vi.fn().mockResolvedValue(0),
  setArticleStarred: vi.fn().mockResolvedValue(undefined),
  setArticleSummary: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../features/feeds/recommendedFeeds", () => ({
  BUNDLED_RECOMMENDED_FEEDS: [],
  fetchRemoteRecommendedFeeds: vi.fn().mockResolvedValue(null),
  loadCachedRecommendedFeeds: vi.fn().mockResolvedValue(null),
  saveCachedRecommendedFeeds: vi.fn().mockResolvedValue(undefined),
  isCacheFresh: vi.fn().mockReturnValue(false),
}));

import { useAppStore } from "./useAppStore";

function lightArticle(id: string): Article {
  return {
    id, feedId: "f1", feedTitle: "源", title: id, link: `https://example.com/${id}`,
    author: null, summary: "摘要", content: "正文摘要", publishedAt: 1, fetchedAt: 1,
    isRead: 1, isStarred: 0, fingerprint: id, entities: "[]",
    contentHtml: "", fullContent: "", fullContentFetchedAt: 0, fullContentHtml: "",
    audioUrl: "", audioDurationSecs: 0, audioMime: "", audioSize: 0,
    aiSummary: "", aiSummaryStyle: "", aiSummaryModel: "", aiSummaryAt: 0,
    readingProgress: 0,
  };
}

function fullArticle(id: string): Article {
  return {
    ...lightArticle(id),
    contentHtml: `<p>${id} digest</p>`,
    fullContent: `${id} full text`,
    fullContentHtml: `<p>${id} full html</p>`,
    fullContentFetchedAt: 123,
    aiSummary: `${id} summary`,
    aiSummaryStyle: "brief",
    aiSummaryModel: "test",
    aiSummaryAt: 456,
  };
}

describe("article body hydration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getArticle.mockImplementation(async (id: string) => fullArticle(id));
    useAppStore.setState({
      articles: [lightArticle("a1"), lightArticle("a2")],
      selectedArticleId: null,
      articleReturnPage: null,
    });
  });

  it("hydrates only the opened article and strips bodies when switching away", async () => {
    useAppStore.getState().selectArticle("a1");
    await vi.waitFor(() => {
      expect(useAppStore.getState().articles.find((a) => a.id === "a1")?.fullContentHtml)
        .toBe("<p>a1 full html</p>");
    });
    expect(useAppStore.getState().articles.find((a) => a.id === "a2")?.fullContentHtml).toBe("");

    useAppStore.getState().selectArticle("a2");
    await vi.waitFor(() => {
      expect(useAppStore.getState().articles.find((a) => a.id === "a2")?.fullContentHtml)
        .toBe("<p>a2 full html</p>");
    });
    expect(useAppStore.getState().articles.find((a) => a.id === "a1")?.fullContentHtml).toBe("");
    expect(useAppStore.getState().articles.find((a) => a.id === "a1")?.aiSummary).toBe("");

    useAppStore.getState().selectArticle(null);
    expect(useAppStore.getState().articles.every((a) => !a.fullContentHtml && !a.aiSummary)).toBe(true);
  });

  it("ignores a stale hydration result after switching articles", async () => {
    let resolveFirst!: (article: Article) => void;
    mocks.getArticle
      .mockImplementationOnce(() => new Promise<Article>((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(async (id: string) => fullArticle(id));

    useAppStore.getState().selectArticle("a1");
    useAppStore.getState().selectArticle("a2");
    await vi.waitFor(() => {
      expect(useAppStore.getState().articles.find((a) => a.id === "a2")?.fullContentHtml)
        .toBe("<p>a2 full html</p>");
    });

    resolveFirst(fullArticle("a1"));
    await Promise.resolve();
    expect(useAppStore.getState().selectedArticleId).toBe("a2");
    expect(useAppStore.getState().articles.find((a) => a.id === "a2")?.fullContentHtml)
      .toBe("<p>a2 full html</p>");
  });
});
