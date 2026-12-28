import { create } from "zustand";
import type { Article, ArticleFilter, Clipping, Feed, NoteWithArticle, ReadingSettings, Settings, ShareCardStyle, TranslationEngine, TranslationTargetLanguage } from "../types";
import { DEFAULT_SETTINGS } from "../types";
import { listFeeds, insertFeed, updateFeed, deleteFeed as repoDeleteFeed } from "../features/feeds/feedRepo";
import { refreshFeed } from "../features/feeds/apiClients";
import { exportOpml, importOpml } from "../features/feeds/opml";
import {
  BUNDLED_RECOMMENDED_FEEDS,
  fetchRemoteRecommendedFeeds,
  isCacheFresh,
  loadCachedRecommendedFeeds,
  saveCachedRecommendedFeeds,
  type RecommendedFeed,
} from "../features/feeds/recommendedFeeds";
import { getArticle, listArticles, setArticleRead, setArticleReadingProgress, setArticlesRead, setArticleStarred, setArticleSummary } from "../features/articles/articleRepo";
import { selectReadTargets, type MarkReadMode } from "../features/articles/batchRead";
export type { MarkReadMode } from "../features/articles/batchRead";
import { cleanupArticles } from "../features/articles/retentionRepo";
import { classifyFullTextError } from "../features/articles/fullTextErrors";
import type { FullTextResult } from "../features/articles/fullTextService";
import { deleteNote, listNotes, updateNote as repoUpdateNote } from "../features/notes/noteRepo";
import { deleteClipping as repoDeleteClipping, insertClipping, listClippings, updateClippingFields } from "../features/clippings/clippingRepo";
import { loadSettings, saveSettings } from "../features/settings/settingsRepo";
import { parseBackup, restoreBackup } from "../features/settings/backup";
import { setUILanguage as applyUILanguage, type UILanguage } from "../i18n";
import { makeId } from "../lib/utils";
import { closeVerificationWindow, deleteTranslationApiKey, isFeedVerified, openVerificationWindow, saveTranslationApiKey } from "../lib/db";
import { deleteClippingFile } from "../lib/clippingFiles";
import { mapWithConcurrency } from "../lib/concurrency";
import { t } from "../i18n";

// Guard against overlapping refreshes. Two concurrent fetches of the same feed
// both see "no existing article" before either inserts, producing duplicates.
let refreshInFlight = false;
let verificationController: AbortController | null = null;
let articleHydrationSeq = 0;
const REFRESH_CONCURRENCY = 4;

/** Drop heavy prose fields from a list entry that is no longer open. */
function stripArticleBody(article: Article): Article {
  if (!article.contentHtml && !article.fullContent && !article.fullContentHtml && !article.aiSummary) {
    return article;
  }
  return {
    ...article,
    contentHtml: "",
    fullContent: "",
    fullContentHtml: "",
    aiSummary: "",
    aiSummaryStyle: "",
    aiSummaryModel: "",
  };
}

function stripAllLoadedBodies(articles: Article[]): Article[] {
  return articles.map(stripArticleBody);
}

/** Promise delay that rejects when aborted, for cancellable feed verification. */
function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export type Page = "reader" | "favorites" | "feeds" | "data" | "settings" | "login";

/** Toast 上可选的操作按钮，例如批量标记已读后的「撤销」。 */
export interface ToastAction {
  label: string;
  onClick: () => void;
  /** 该操作所属的 toast 文本；文本变化后操作自动失效，避免残留到新 toast。 */
  toast: string;
}

interface RefreshReport {
  feedTitle: string;
  added: number;
  duplicates: number;
  error?: string;
}

interface AppState {
  feeds: Feed[];
  recommendedFeeds: RecommendedFeed[];
  articles: Article[];
  notes: NoteWithArticle[];
  clippings: Clipping[];
  settings: Settings;
  page: Page;
  activeFilter: ArticleFilter;
  selectedArticleId: string | null;
  /** Page the reader was opened from; restored when the article is closed. */
  articleReturnPage: Page | null;
  /** Articles already read during the current unread-filter session. */
  unreadSessionReadIds: Set<string>;
  loading: boolean;
  busy: boolean;
  refreshingFeedId: string | null;
  fullTextLoadingId: string | null;
  toast: string | null;
  toastAction: ToastAction | null;
  reports: RefreshReport[];

  initialize: () => Promise<void>;
  loadRecommendedFeeds: () => Promise<void>;
  setPage: (page: Page) => void;
  setFilter: (filter: ArticleFilter) => void;
  selectArticle: (id: string | null) => void;
  /** Save the reader's scroll fraction for an article (0–1). */
  saveReadingProgress: (id: string, progress: number) => void;
  loadFullText: (id: string, force?: boolean) => Promise<FullTextResult | null>;
  saveArticleSummary: (id: string, summary: string, style: string, model: string) => Promise<void>;
  refreshAll: () => Promise<void>;
  refreshOne: (id: string) => Promise<void>;
  verifyFeed: (id: string) => Promise<void>;
  addFeed: (input: { url: string; title?: string; folder?: string; kind?: Feed["kind"]; apiBase?: string; apiToken?: string }) => Promise<void>;
  setFeedFolder: (id: string, folder: string | null) => Promise<void>;
  setFeedCollapsed: (id: string, collapsed: boolean) => Promise<void>;
  deleteFeed: (id: string) => Promise<void>;
  importFeedsFromOpml: (xml: string) => Promise<void>;
  exportFeedsToOpml: () => Promise<string>;
  toggleRead: (id: string) => Promise<void>;
  /** 批量标记单个订阅源的文章已读，返回是否实际改动了文章。 */
  markFeedRead: (feedId: string, ids: string[], mode: MarkReadMode) => Promise<boolean>;
  toggleStarred: (id: string) => Promise<void>;
  addNote: (articleId: string, quote: string) => Promise<void>;
  updateNote: (id: string, quote: string) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;
  addClipping: (clipping: Clipping) => Promise<void>;
  updateClipping: (id: string, patch: { title?: string; url?: string; summary?: string }) => Promise<void>;
  deleteClipping: (id: string) => Promise<void>;
  /** Poll for clippings written directly by the Native Messaging host. */
  syncClippings: () => Promise<number>;
  openNote: (id: string) => Promise<void>;
  setTheme: (theme: Settings["theme"]) => Promise<void>;
  setUILanguage: (language: UILanguage) => Promise<void>;
  setAutoRefreshMinutes: (minutes: number) => Promise<void>;
  setTranslationEnabled: (enabled: boolean) => Promise<void>;
  setTranslationEngine: (engine: TranslationEngine) => Promise<void>;
  setTranslationTargetLanguage: (language: TranslationTargetLanguage) => Promise<void>;
  setShareCardStyle: (style: ShareCardStyle) => Promise<void>;
  setRetentionDays: (days: number) => Promise<void>;
  /** Persist immersive reading typography changes. */
  updateReadingSettings: (patch: Partial<ReadingSettings>) => Promise<void>;
  cleanupArticlesNow: () => Promise<void>;
  importBackup: (text: string) => Promise<void>;
  updateTranslationConfig: (input: { baseUrl: string; model: string }) => Promise<void>;
  saveTranslationKey: (key: string) => Promise<void>;
  clearTranslationKey: () => Promise<void>;
  showToast: (message: string, action?: Omit<ToastAction, "toast"> | null) => void;
  clearToast: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  feeds: [],
  recommendedFeeds: BUNDLED_RECOMMENDED_FEEDS,
  articles: [],
  notes: [],
  clippings: [],
  settings: DEFAULT_SETTINGS,
  page: "reader",
  activeFilter: { type: "all" },
  selectedArticleId: null,
  articleReturnPage: null,
  unreadSessionReadIds: new Set<string>(),
  loading: false,
  busy: false,
  refreshingFeedId: null,
  fullTextLoadingId: null,
  toast: null,
  toastAction: null,
  reports: [],

  initialize: async () => {
    set({ loading: true });
    try {
      const settings = await loadSettings();
      // Retention runs before the first read so the list never shows articles
      // that are already gone. A failure here must not block startup.
      let cleanedUp = 0;
      if (settings.retentionDays > 0) {
        try {
          cleanedUp = await cleanupArticles(settings.retentionDays);
        } catch {
          // Keep loading; the manual cleanup in settings still works.
        }
      }
      const [feeds, articles, notes, clippings, cachedRecommended] = await Promise.all([
        listFeeds(),
        listArticles(),
        listNotes(),
        listClippings(),
        loadCachedRecommendedFeeds(),
      ]);
      set({
        feeds,
        articles,
        notes,
        clippings,
        settings,
        // Paint the last successfully fetched list immediately; no network wait.
        ...(cachedRecommended ? { recommendedFeeds: cachedRecommended.feeds } : {}),
        ...(cleanedUp > 0 ? { toast: t("已按保留策略清理 {v0} 篇旧文章", { v0: cleanedUp }) } : {}),
      });
      applyTheme(settings.theme);
      applyUILanguage(settings.uiLanguage);
      // Keep startup fast: refresh the recommended list silently in the background.
      void get().loadRecommendedFeeds();
    } catch (error) {
      set({ toast: t("初始化失败：{v0}", { v0: errorText(error) }) });
    } finally {
      set({ loading: false });
    }
  },

  loadRecommendedFeeds: async () => {
    try {
      const cached = await loadCachedRecommendedFeeds();
      if (cached && isCacheFresh(cached)) return;
      const remote = await fetchRemoteRecommendedFeeds();
      if (remote && remote.length > 0) {
        set({ recommendedFeeds: remote });
        // Best effort: a storage failure must not discard a successful refresh.
        await saveCachedRecommendedFeeds(remote).catch(() => undefined);
      }
    } catch {
      // Background refresh is best-effort: keep the cached or bundled list
      // instead of emitting an unhandled rejection when the network fails.
    }
  },

  setPage: (page) => {
    // Leaving the feed manager means the user is no longer waiting on the
    // verification window; stop polling so it cannot outlive the interaction.
    if (page !== "feeds") verificationController?.abort();
    set({ page });
  },
  setFilter: (filter) =>
    set({
      activeFilter: filter,
      selectedArticleId: null,
      unreadSessionReadIds: new Set<string>(),
      articles: stripAllLoadedBodies(get().articles),
    }),
  selectArticle: (id) => {
    if (!id) {
      // Return to the page the reader was opened from (e.g. favorites), so a
      // platform back gesture does not drop the user on the article list.
      const returnPage = get().articleReturnPage;
      set({
        selectedArticleId: null,
        articleReturnPage: null,
        articles: stripAllLoadedBodies(get().articles),
        ...(returnPage ? { page: returnPage } : {}),
      });
      return;
    }
    const currentPage = get().page;
    const returnPage = currentPage === "reader" ? get().articleReturnPage : currentPage;
    set({ selectedArticleId: id, articleReturnPage: returnPage });
    // Keep articles opened in the current unread session visible until the
    // user re-enters the unread filter, so the list does not jump away.
    if (get().activeFilter.type === "unread") {
      set({ unreadSessionReadIds: new Set(get().unreadSessionReadIds).add(id) });
    }
    const article = get().articles.find((item) => item.id === id);
    if (!article) {
      // Search can surface articles outside the loaded list window.
      void hydrateArticleBody(id)
        .then((found) => {
          if (!found || found.isRead) return;
          return setArticleRead(found.id, true).then(() => {
            set({
              articles: get().articles.map((item) =>
                item.id === found.id ? { ...item, isRead: 1 } : item,
              ),
            });
          });
        })
        .catch((error) => set({ toast: t("打开文章失败：{v0}", { v0: errorText(error) }) }));
      return;
    }
    void hydrateArticleBody(id).catch((error) => set({ toast: t("打开文章失败：{v0}", { v0: errorText(error) }) }));
    // Opening an article marks it read; manual "mark unread" stays available.
    if (!article.isRead) {
      void setArticleRead(id, true)
        .then(() => {
          set({
            articles: get().articles.map((item) =>
              item.id === id ? { ...item, isRead: 1 } : item,
            ),
          });
        })
        .catch((error) => set({ toast: t("标记已读失败：{v0}", { v0: errorText(error) }) }));
    }
  },
  saveReadingProgress: (id, progress) => {
    const clamped = Math.min(1, Math.max(0, progress));
    set({
      articles: get().articles.map((item) =>
        item.id === id ? { ...item, readingProgress: clamped } : item,
      ),
    });
    void setArticleReadingProgress(id, clamped).catch(() => undefined);
  },

  loadFullText: async (id, force = false) => {
    // Ensure the full row is hydrated before deciding whether cached prose exists.
    const article = (await hydrateArticleBody(id)) ?? get().articles.find((item) => item.id === id);
    if (!article || !article.link || article.audioUrl) return null;
    if (get().fullTextLoadingId === id) return null;

    const RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
    if (!force && article.fullContentHtml) return null;
    // A legacy cache holding plain text only must be re-fetched to obtain HTML.
    const isLegacyTextOnly = Boolean(article.fullContent) && !article.fullContentHtml;
    if (
      !force &&
      !isLegacyTextOnly &&
      article.fullContentFetchedAt > 0 &&
      Date.now() - article.fullContentFetchedAt < RETRY_AFTER_MS
    ) return null;

    set({ fullTextLoadingId: id });
    try {
      const { fetchFullText, cacheFullText } = await import("../features/articles/fullTextService");
      const result = await fetchFullText(article);
      if (result.status !== "ok") {
        return {
          ...result,
          error: result.error ?? classifyFullTextError(result.message ?? t("未能提取到正文")),
        };
      }
      await cacheFullText(id, result);
      set({
        articles: get().articles.map((item) =>
          item.id === id
            ? {
                ...item,
                fullContent: result.text,
                fullContentHtml: result.html,
                fullContentFetchedAt: Date.now(),
              }
            : item,
        ),
      });
      return result;
    } catch (error) {
      return {
        text: "",
        html: "",
        status: "error" as const,
        message: errorText(error),
        error: classifyFullTextError(error),
      };
    } finally {
      set({ fullTextLoadingId: null });
    }
  },

  saveArticleSummary: async (id, summary, style, model) => {
    const generatedAt = Date.now();
    await setArticleSummary(id, summary, style, model, generatedAt);
    set({
      articles: get().articles.map((item) =>
        item.id === id
          ? {
              ...item,
              aiSummary: summary,
              aiSummaryStyle: style,
              aiSummaryModel: model,
              aiSummaryAt: generatedAt,
            }
          : item,
      ),
    });
  },

  refreshAll: async () => {
    if (refreshInFlight) return;
    const { feeds } = get();
    if (feeds.length === 0) {
      set({ toast: t("还没有订阅源，先添加一个吧") });
      return;
    }
    refreshInFlight = true;
    set({ busy: true, refreshingFeedId: null, reports: [] });
    const reports: RefreshReport[] = [];
    try {
      // Fetch with bounded concurrency, then apply state updates in feed order
      // so progress reports and error summaries stay stable.
      const outcomes = await mapWithConcurrency(feeds, REFRESH_CONCURRENCY, async (feed) => {
        try {
          return { feed, result: await refreshFeed(feed) };
        } catch (error) {
          return { feed, result: { added: 0, duplicates: 0, total: 0, error: errorText(error) } };
        }
      });
      for (const { feed, result } of outcomes) {
        const lastError = result.error ?? null;
        if (feed.lastError !== lastError) {
          await updateFeed(feed.id, { lastError });
          set({ feeds: get().feeds.map((item) => item.id === feed.id ? { ...item, lastError } : item) });
        }
        reports.push({ feedTitle: feed.title, added: result.added, duplicates: result.duplicates, error: result.error });
        set({ reports: [...reports] });
      }
      const [articles, updatedFeeds] = await Promise.all([
        listArticles(),
        listFeeds(),
      ]);
      const totalAdded = reports.reduce((sum, report) => sum + report.added, 0);
      const failed = reports.filter((r) => r.error);
      set({
        articles,
        feeds: updatedFeeds,
        toast: failed.length > 0
          ? t("{v0} 个源更新失败：{v1} — {v2}", { v0: failed.length, v1: failed[0].feedTitle, v2: failed[0].error })
          : t("已更新 {v0} 个订阅源，新增 {v1} 篇文章", { v0: reports.length, v1: totalAdded }),
      });
    } catch (error) {
      set({ toast: t("刷新失败：{v0}", { v0: errorText(error) }) });
    } finally {
      // Always release both flags, even on error, so the UI never sticks.
      refreshInFlight = false;
      set({ busy: false, refreshingFeedId: null });
    }
  },

  refreshOne: async (id) => {
    if (refreshInFlight) return;
    const feed = get().feeds.find((item) => item.id === id);
    if (!feed) return;
    refreshInFlight = true;
    set({ busy: true, refreshingFeedId: id });
    try {
      let result;
      try {
        result = await refreshFeed(feed);
      } catch (error) {
        result = { added: 0, duplicates: 0, total: 0, error: errorText(error) };
      }
      const lastError = result.error ?? null;
      if (feed.lastError !== lastError) {
        await updateFeed(feed.id, { lastError });
        set({ feeds: get().feeds.map((item) => item.id === id ? { ...item, lastError } : item) });
      }
      const [articles, feeds] = await Promise.all([listArticles(), listFeeds()]);
      set({
        articles,
        feeds,
        toast: result.error
          ? t("{v0} 更新失败：{v1}", { v0: feed.title, v1: result.error })
          : t("{v0}：新增 {v1} 篇，重复 {v2} 篇", { v0: feed.title, v1: result.added, v2: result.duplicates }),
      });
    } catch (error) {
      set({ toast: t("刷新失败：{v0}", { v0: errorText(error) }) });
    } finally {
      refreshInFlight = false;
      set({ busy: false, refreshingFeedId: null });
    }
  },

  verifyFeed: async (id) => {
    const feed = get().feeds.find((item) => item.id === id);
    if (!feed || feed.kind !== "rss") return;
    // Re-clicking the shield button (or deleting the feed) cancels the old wait.
    verificationController?.abort();
    const controller = new AbortController();
    verificationController = controller;
    try {
      const siteUrl = new URL(feed.url).origin;
      await openVerificationWindow(siteUrl, feed.url);
      set({ toast: t("已在单独窗口打开站点，请完成验证；完成后会自动抓取（切换页面会取消等待）") });

      // Poll for the verified feed captured by the in-app browser.
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await delay(2000, controller.signal);
        if (controller.signal.aborted) return;
        if (await isFeedVerified(feed.url)) {
          set({ toast: t("验证成功，正在抓取文章…") });
          await closeVerificationWindow().catch(() => undefined);
          await get().refreshOne(id);
          return;
        }
      }
      set({ toast: t("等待验证超时，请确认已在弹出窗口完成验证后，再点一次盾牌按钮") });
    } catch (error) {
      if (!controller.signal.aborted) {
        set({ toast: t("验证失败：{v0}", { v0: errorText(error) }) });
      }
    } finally {
      if (verificationController === controller) {
        verificationController = null;
      }
    }
  },

  addFeed: async (input) => {
    try {
      let title = input.title?.trim();
      if (!title && input.kind === "rss") {
        const { probeFeedTitle } = await import("../features/feeds/rssService");
        try {
          title = await probeFeedTitle(input.url);
        } catch {
          title = input.url;
        }
      }
      const id = makeId("f_");
      await insertFeed({
        id,
        title: title || input.url,
        url: input.url,
        kind: input.kind ?? "rss",
        folder: input.folder?.trim() || null,
        apiBase: input.apiBase ?? null,
        lastFetchedAt: null,
        lastError: null,
        collapsedInList: false,
        createdAt: Date.now(),
      }, input.apiToken?.trim() || null);
      set({ feeds: await listFeeds(), toast: t("订阅源已添加") });
      // Bounded wait for an unrelated refresh; never spin forever on a slow
      // feed, and tell the user to retry instead of silently dropping it.
      const deadline = Date.now() + 3000;
      while (refreshInFlight && Date.now() < deadline) {
        await delay(100);
      }
      if (refreshInFlight) {
        set({ toast: t("订阅源已添加；当前正在刷新其他源，请稍后手动刷新") });
        return;
      }
      await get().refreshOne(id);
    } catch (error) {
      set({ toast: t("添加订阅源失败：{v0}", { v0: errorText(error) }) });
    }
  },

  setFeedFolder: async (id, folder) => {
    try {
      await updateFeed(id, { folder });
      set({ feeds: await listFeeds(), toast: folder ? t("已移入分组「{v0}」", { v0: folder }) : t("已移出分组") });
    } catch (error) {
      set({ toast: t("移动分组失败：{v0}", { v0: errorText(error) }) });
    }
  },

  setFeedCollapsed: async (id, collapsed) => {
    try {
      await updateFeed(id, { collapsedInList: collapsed });
      set({
        feeds: await listFeeds(),
        toast: collapsed ? t("该订阅源已在文章列表中折叠") : t("该订阅源已在文章列表中展开"),
      });
    } catch (error) {
      set({ toast: t("更新列表折叠设置失败：{v0}", { v0: errorText(error) }) });
    }
  },

  deleteFeed: async (id) => {
    // Only one verification flow can be active at a time; abort it on any delete.
    verificationController?.abort();
    try {
      await repoDeleteFeed(id);
      const current = get().activeFilter;
      const nextFilter: ArticleFilter =
        current.type === "feed" && current.id === id ? { type: "all" } : current;
      set({
        feeds: await listFeeds(),
        articles: await listArticles(),
        notes: await listNotes(),
        activeFilter: nextFilter,
        toast: t("订阅源已删除"),
      });
    } catch (error) {
      set({ toast: t("删除订阅源失败：{v0}", { v0: errorText(error) }) });
    }
  },

  importFeedsFromOpml: async (xml) => {
    try {
      const count = await importOpml(xml);
      set({ feeds: await listFeeds(), toast: t("已从 OPML 导入 {v0} 个订阅源", { v0: count }) });
    } catch (error) {
      set({ toast: t("OPML 导入失败：{v0}", { v0: errorText(error) }) });
    }
  },

  exportFeedsToOpml: exportOpml,

  toggleRead: async (id) => {
    const article = get().articles.find((item) => item.id === id);
    if (!article) return;
    const isUnreadSession = get().activeFilter.type === "unread";
    const next = article.isRead ? 0 : 1;
    try {
      await setArticleRead(id, next === 1);
      const retained = new Set(get().unreadSessionReadIds);
      if (next === 1 && isUnreadSession) retained.add(id);
      else retained.delete(id);
      set({
        articles: get().articles.map((item) => (item.id === id ? { ...item, isRead: next } : item)),
        unreadSessionReadIds: retained,
      });
    } catch (error) {
      set({ toast: t("标记已读失败：{v0}", { v0: errorText(error) }) });
    }
  },

  markFeedRead: async (feedId, ids, mode) => {
    const byId = new Map(get().articles.map((item) => [item.id, item]));
    // 调用方按发布时间倒序传入 ids；keepRecent 依赖这个顺序保留最新的 N 篇。
    const candidates = ids
      .map((id) => byId.get(id))
      .filter((item): item is NonNullable<typeof item> =>
        !!item && item.feedId === feedId && !item.isRead,
      );
    const targetIds = selectReadTargets(candidates, mode);
    if (targetIds.length === 0) return false;

    const changedIds = new Set(targetIds);
    try {
      await setArticlesRead(targetIds, true);
      const retained = new Set(get().unreadSessionReadIds);
      targetIds.forEach((id) => retained.add(id));
      set({
        articles: get().articles.map((item) =>
          changedIds.has(item.id) ? { ...item, isRead: 1 } : item,
        ),
        unreadSessionReadIds: retained,
      });

      const label =
        mode.type === "all" ? t("全部已读") : t("已清除较早的 {v0} 篇未读", { v0: targetIds.length });
      get().showToast(
        mode.type === "all"
          ? t("已将 {v0} 篇标为已读", { v0: targetIds.length })
          : label,
        {
          label: t("撤销"),
          onClick: () => {
            void setArticlesRead(targetIds, false)
              .then(() => {
                const restored = new Set(get().unreadSessionReadIds);
                targetIds.forEach((id) => restored.delete(id));
                set({
                  articles: get().articles.map((item) =>
                    changedIds.has(item.id) ? { ...item, isRead: 0 } : item,
                  ),
                  unreadSessionReadIds: restored,
                });
                get().clearToast();
                get().showToast(t("已撤销"));
              })
              .catch((error) => {
                get().clearToast();
                get().showToast(t("撤销失败：{v0}", { v0: errorText(error) }));
              });
          },
        },
      );
      return true;
    } catch (error) {
      set({ toast: t("批量标记已读失败：{v0}", { v0: errorText(error) }), toastAction: null });
      return false;
    }
  },

  toggleStarred: async (id) => {
    const article = get().articles.find((item) => item.id === id);
    if (!article) return;
    const next = article.isStarred ? 0 : 1;
    try {
      await setArticleStarred(id, next === 1);
      set({
        articles: get().articles.map((item) => item.id === id ? { ...item, isStarred: next } : item),
      });
    } catch (error) {
      set({ toast: t("收藏失败：{v0}", { v0: errorText(error) }) });
    }
  },

  addNote: async (articleId, quote) => {
    const text = quote.trim();
    if (!text) return;
    try {
      const clipping: Clipping = {
        id: makeId("c_"),
        kind: "note",
        title: get().articles.find((item) => item.id === articleId)?.title || "",
        url: "",
        summary: text,
        mediaPath: "",
        mimeType: "",
        tags: "[]",
        source: "note",
        articleId,
        createdAt: Date.now(),
      };
      await insertClipping(clipping);
      set({ clippings: [clipping, ...get().clippings], toast: t("已保存为笔记") });
    } catch (error) {
      set({ toast: t("笔记保存失败：{v0}", { v0: errorText(error) }) });
    }
  },

  updateNote: async (id, quote) => {
    const text = quote.trim();
    if (!text) return;
    try {
      await repoUpdateNote(id, text);
      set({
        notes: await listNotes(),
        clippings: get().clippings.map((c) => c.id === id ? { ...c, summary: text } : c),
        toast: t("笔记已更新"),
      });
    } catch (error) {
      set({ toast: t("笔记更新失败：{v0}", { v0: errorText(error) }) });
    }
  },

  deleteNote: async (id) => {
    try {
      await deleteNote(id);
      set({
        notes: get().notes.filter((note) => note.id !== id),
        clippings: get().clippings.filter((c) => c.id !== id),
        toast: t("笔记已删除"),
      });
    } catch (error) {
      set({ toast: t("笔记删除失败：{v0}", { v0: errorText(error) }) });
    }
  },

  addClipping: async (clipping) => {
    try {
      await insertClipping(clipping);
      set({
        clippings: [clipping, ...get().clippings],
        ...(clipping.kind === "note" ? { notes: await listNotes() } : {}),
        toast: t("已保存到剪藏"),
      });
    } catch (error) {
      set({ toast: t("剪藏保存失败：{v0}", { v0: errorText(error) }) });
    }
  },

  updateClipping: async (id, patch) => {
    try {
      const current = get().clippings.find((item) => item.id === id);
      if (!current) return;
      const next: Clipping = {
        ...current,
        title: patch.title ?? current.title,
        url: patch.url ?? current.url,
        summary: patch.summary ?? current.summary,
      };
      await updateClippingFields(id, patch);
      set({
        clippings: get().clippings.map((item) => item.id === id ? next : item),
        ...(current.kind === "note" ? { notes: await listNotes() } : {}),
        toast: t("剪藏已更新"),
      });
    } catch (error) {
      set({ toast: t("剪藏更新失败：{v0}", { v0: errorText(error) }) });
    }
  },

  syncClippings: async () => {
    try {
      const latest = await listClippings();
      const known = new Set(get().clippings.map((clipping) => clipping.id));
      const fresh = latest.filter((clipping) => !known.has(clipping.id));
      if (fresh.length === 0) return 0;
      // Drop rows deleted elsewhere so the list stays in sync too.
      set({
        clippings: latest,
        toast: fresh.length === 1
          ? t("已收到剪藏：{v0}", { v0: fresh[0].title || t("新内容") })
          : t("已收到 {v0} 条剪藏", { v0: fresh.length }),
      });
      return fresh.length;
    } catch {
      return 0;
    }
  },

  deleteClipping: async (id) => {
    try {
      const item = get().clippings.find((clipping) => clipping.id === id);
      await repoDeleteClipping(id);
      if (item?.mediaPath) {
        try {
          await deleteClippingFile(item.mediaPath);
        } catch {
          // The database row is already gone; a stale attachment is harmless.
        }
      }
      set({
        clippings: get().clippings.filter((clipping) => clipping.id !== id),
        toast: t("剪藏已删除"),
      });
    } catch (error) {
      set({ toast: t("剪藏删除失败：{v0}", { v0: errorText(error) }) });
    }
  },

  openNote: async (id) => {
    const note = get().notes.find((item) => item.id === id);
    if (!note) return;
    try {
      const existing = get().articles.find((item) => item.id === note.articleId);
      const article = existing ?? await getArticle(note.articleId);
      if (!article) {
        set({ notes: await listNotes(), toast: t("这篇原文已被删除") });
        return;
      }
      set({
        page: "reader",
        activeFilter: { type: "all" },
        selectedArticleId: article.id,
        unreadSessionReadIds: new Set<string>(),
        articles: get().articles.some((item) => item.id === article.id)
          ? get().articles
          : [article, ...get().articles],
      });
      get().selectArticle(article.id);
    } catch (error) {
      set({ toast: t("打开原文失败：{v0}", { v0: errorText(error) }) });
    }
  },

  setTheme: async (theme) => {
    const settings = { ...get().settings, theme };
    try {
      await saveSettings(settings);
      applyTheme(theme);
      set({ settings });
    } catch (error) {
      set({ toast: t("主题设置失败：{v0}", { v0: errorText(error) }) });
    }
  },

  setUILanguage: async (language) => {
    const settings = { ...get().settings, uiLanguage: language };
    try {
      await saveSettings(settings);
      applyUILanguage(language);
      set({ settings });
    } catch (error) {
      set({ toast: t("界面语言设置失败：{v0}", { v0: errorText(error) }) });
    }
  },

  setAutoRefreshMinutes: async (minutes) => {
    const settings = { ...get().settings, autoRefreshMinutes: minutes };
    try {
      await saveSettings(settings);
      set({ settings, toast: minutes === 0 ? t("已关闭自动刷新") : t("已设置为每 {v0} 分钟自动刷新", { v0: minutes }) });
    } catch (error) {
      set({ toast: t("设置自动刷新失败：{v0}", { v0: errorText(error) }) });
    }
  },

  setTranslationEnabled: async (enabled) => {
    const settings = { ...get().settings, translationEnabled: enabled };
    try {
      await saveSettings(settings);
      set({ settings });
    } catch (error) {
      set({ toast: t("翻译设置失败：{v0}", { v0: errorText(error) }) });
    }
  },

  setTranslationEngine: async (engine) => {
    const settings = { ...get().settings, translationEngine: engine };
    try {
      await saveSettings(settings);
      set({ settings });
    } catch (error) {
      set({ toast: t("翻译引擎设置失败：{v0}", { v0: errorText(error) }) });
    }
  },

  setTranslationTargetLanguage: async (language) => {
    const settings = { ...get().settings, translationTargetLanguage: language };
    try {
      await saveSettings(settings);
      set({ settings });
    } catch (error) {
      set({ toast: t("目标语言设置失败：{v0}", { v0: errorText(error) }) });
    }
  },

  setShareCardStyle: async (style) => {
    const settings = { ...get().settings, shareCardStyle: style };
    try {
      await saveSettings(settings);
      set({ settings });
    } catch (error) {
      set({ toast: t("分享风格保存失败：{v0}", { v0: errorText(error) }) });
    }
  },

  setRetentionDays: async (days) => {
    const settings = { ...get().settings, retentionDays: days };
    try {
      await saveSettings(settings);
      set({
        settings,
        toast: days > 0 ? t("自动清理已开启：只保留最近 {v0} 天", { v0: days }) : t("自动清理已关闭"),
      });
    } catch (error) {
      set({ toast: t("保留策略保存失败：{v0}", { v0: errorText(error) }) });
    }
  },

  updateReadingSettings: async (patch) => {
    const settings = { ...get().settings, ...patch };
    try {
      await saveSettings(settings);
      set({ settings });
    } catch (error) {
      set({ toast: t("阅读排版保存失败：{v0}", { v0: errorText(error) }) });
    }
  },

  cleanupArticlesNow: async () => {
    set({ busy: true });
    try {
      const removed = await cleanupArticles(get().settings.retentionDays);
      const [articles, notes] = await Promise.all([listArticles(), listNotes()]);
      const alive = new Set(articles.map((article) => article.id));
      const selected = get().selectedArticleId;
      set({
        articles,
        notes,
        selectedArticleId: selected && alive.has(selected) ? selected : null,
        toast: removed > 0 ? t("已清理 {v0} 篇文章", { v0: removed }) : t("没有符合条件的文章"),
      });
    } catch (error) {
      set({ toast: t("清理失败：{v0}", { v0: errorText(error) }) });
    } finally {
      set({ busy: false });
    }
  },

  importBackup: async (text) => {
    set({ busy: true });
    try {
      const summary = await restoreBackup(parseBackup(text));
      await get().initialize();
      set({
        toast: t("备份已导入：{v0} 个订阅源、{v1} 篇文章、{v2} 条笔记、{v3} 条剪藏", { v0: summary.feeds, v1: summary.articles, v2: summary.notes, v3: summary.clippings }),
      });
    } catch (error) {
      set({ toast: t("导入备份失败：{v0}", { v0: errorText(error) }) });
    } finally {
      set({ busy: false });
    }
  },

  updateTranslationConfig: async ({ baseUrl, model }) => {
    const settings = {
      ...get().settings,
      translationBaseUrl: baseUrl.trim(),
      translationModel: model.trim(),
    };
    try {
      await saveSettings(settings);
      set({ settings, toast: t("翻译引擎配置已保存") });
    } catch (error) {
      set({ toast: t("翻译配置保存失败：{v0}", { v0: errorText(error) }) });
    }
  },

  saveTranslationKey: async (key) => {
    try {
      await saveTranslationApiKey(key.trim());
      set({ toast: key.trim() ? t("翻译 API Key 已保存到系统钥匙串") : t("翻译 API Key 已清除") });
    } catch (error) {
      set({ toast: t("保存翻译 API Key 失败：{v0}", { v0: errorText(error) }) });
    }
  },

  clearTranslationKey: async () => {
    try {
      await deleteTranslationApiKey();
      set({ toast: t("翻译 API Key 已清除") });
    } catch (error) {
      set({ toast: t("清除翻译 API Key 失败：{v0}", { v0: errorText(error) }) });
    }
  },

  showToast: (message, action) =>
    set({ toast: message, toastAction: action ? { ...action, toast: message } : null }),
  clearToast: () => set({ toast: null, toastAction: null }),
}));

let themeMediaQuery: MediaQueryList | null = null;
let themeMediaListener: (() => void) | null = null;

/** Load the full article row for the currently open article into the store. */
async function hydrateArticleBody(id: string): Promise<Article | null> {
  if (useAppStore.getState().selectedArticleId !== id) return null;
  const seq = ++articleHydrationSeq;
  const full = await getArticle(id);
  if (seq !== articleHydrationSeq || useAppStore.getState().selectedArticleId !== id || !full) return null;
  const current = useAppStore.getState().articles;
  const exists = current.some((item) => item.id === id);
  useAppStore.setState({
    articles: exists
      ? current.map((item) => (item.id === id ? full : stripArticleBody(item)))
      : [full, ...stripAllLoadedBodies(current)],
  });
  return full;
}

function applyTheme(theme: Settings["theme"]) {
  const root = document.documentElement;
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  const update = () => {
    const isDark = theme === "dark" || (theme === "system" && query.matches);
    root.classList.toggle("dark", isDark);
  };
  update();

  // Only "system" needs a live listener. Replace the previous one so changing
  // themes never leaves a stale handler that fights the new setting.
  if (themeMediaQuery && themeMediaListener) {
    themeMediaQuery.removeEventListener("change", themeMediaListener);
    themeMediaQuery = null;
    themeMediaListener = null;
  }
  if (theme === "system") {
    themeMediaListener = update;
    query.addEventListener("change", themeMediaListener);
    themeMediaQuery = query;
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

if (typeof window !== "undefined") {
  window.addEventListener("foxnest:storage-error", () => {
    useAppStore.getState().showToast(t("本地数据保存失败，请检查浏览器存储空间或隐私模式"));
  });
}
