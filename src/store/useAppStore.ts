import { create } from "zustand";
import type { AggregationStrength, Article, ArticleFilter, Clipping, Feed, NoteWithArticle, Settings, TopicWithArticles, TranslationEngine } from "../types";
import { DEFAULT_SETTINGS, STRENGTH_PRESETS } from "../types";
import { listFeeds, insertFeed, updateFeed, deleteFeed as repoDeleteFeed } from "../features/feeds/feedRepo";
import { refreshFeed } from "../features/feeds/apiClients";
import { exportOpml, importOpml } from "../features/feeds/opml";
import { getArticle, listArticles, setArticleRead, setArticleStarred } from "../features/articles/articleRepo";
import { cleanupArticles } from "../features/articles/retentionRepo";
import { deleteNote, insertNote, listNotes } from "../features/notes/noteRepo";
import { deleteClipping as repoDeleteClipping, insertClipping, listClippings } from "../features/clippings/clippingRepo";
import { deleteTopic, removeArticleFromTopic, saveManualTopic } from "../features/clustering/topicRepo";
import { clusterArticle, consolidateTopics, loadTopicsFromSnapshot, reclusterAll, saveTopicsToSnapshot } from "../features/clustering/clusterEngine";
import { loadSettings, saveSettings } from "../features/settings/settingsRepo";
import { parseBackup, restoreBackup } from "../features/settings/backup";
import { makeId } from "../lib/utils";
import { closeVerificationWindow, deleteTranslationApiKey, isFeedVerified, openVerificationWindow, saveTranslationApiKey } from "../lib/db";
import { deleteClippingFile } from "../lib/clipBridge";

// Guard against overlapping refreshes. Two concurrent fetches of the same feed
// both see "no existing article" before either inserts, producing duplicates.
let refreshInFlight = false;
let verificationController: AbortController | null = null;
let verifyingFeedId: string | null = null;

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

/**
 * Topics hold their own copies of articles. Keep read/starred changes in sync,
 * otherwise rows rendered from a topic (e.g. an expanded cluster) never update.
 */
function patchTopicArticles(
  topics: TopicWithArticles[],
  ids: Set<string>,
  patch: Partial<Article>,
): TopicWithArticles[] {
  if (ids.size === 0) return topics;
  return topics.map((topic) =>
    topic.articles.some((article) => ids.has(article.id))
      ? {
          ...topic,
          articles: topic.articles.map((article) =>
            ids.has(article.id) ? { ...article, ...patch } : article,
          ),
        }
      : topic,
  );
}

export type Page = "reader" | "notes" | "favorites" | "topics" | "feeds" | "settings";
export type FavoriteTab = "articles" | "clippings";

interface RefreshReport {
  feedTitle: string;
  added: number;
  duplicates: number;
  error?: string;
}

interface AppState {
  feeds: Feed[];
  articles: Article[];
  topics: TopicWithArticles[];
  notes: NoteWithArticle[];
  clippings: Clipping[];
  settings: Settings;
  page: Page;
  favoriteTab: FavoriteTab;
  activeFilter: ArticleFilter;
  selectedArticleId: string | null;
  /** Articles already read during the current unread-filter session. */
  unreadSessionReadIds: Set<string>;
  expandedTopicId: string | null;
  loading: boolean;
  busy: boolean;
  refreshingFeedId: string | null;
  fullTextLoadingId: string | null;
  toast: string | null;
  reports: RefreshReport[];

  initialize: () => Promise<void>;
  setPage: (page: Page) => void;
  setFavoriteTab: (tab: FavoriteTab) => void;
  setFilter: (filter: ArticleFilter) => void;
  selectArticle: (id: string | null) => void;
  loadFullText: (id: string, force?: boolean) => Promise<void>;
  toggleTopic: (id: string | null) => void;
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
  markTopicAsRead: (topicId: string, keepArticleId?: string) => Promise<void>;
  toggleStarred: (id: string) => Promise<void>;
  addNote: (articleId: string, quote: string) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;
  addClipping: (clipping: Clipping) => Promise<void>;
  deleteClipping: (id: string) => Promise<void>;
  openNote: (id: string) => Promise<void>;
  setStrength: (strength: AggregationStrength) => Promise<void>;
  setTimeWindow: (hours: number) => Promise<void>;
  setTheme: (theme: Settings["theme"]) => Promise<void>;
  setConvertTraditional: (enabled: boolean) => Promise<void>;
  setAutoRefreshMinutes: (minutes: number) => Promise<void>;
  setTranslationEnabled: (enabled: boolean) => Promise<void>;
  setTranslationEngine: (engine: TranslationEngine) => Promise<void>;
  setRetentionDays: (days: number) => Promise<void>;
  cleanupArticlesNow: () => Promise<void>;
  importBackup: (text: string) => Promise<void>;
  updateTranslationConfig: (input: { baseUrl: string; model: string }) => Promise<void>;
  saveTranslationKey: (key: string) => Promise<void>;
  clearTranslationKey: () => Promise<void>;
  splitArticleFromTopic: (topicId: string, articleId: string) => Promise<void>;
  mergeTopicInto: (sourceId: string, targetId: string) => Promise<void>;
  removeTopic: (topicId: string) => Promise<void>;
  showToast: (message: string) => void;
  clearToast: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  feeds: [],
  articles: [],
  topics: [],
  notes: [],
  clippings: [],
  settings: DEFAULT_SETTINGS,
  page: "reader",
  favoriteTab: "articles",
  activeFilter: { type: "all" },
  selectedArticleId: null,
  unreadSessionReadIds: new Set<string>(),
  expandedTopicId: null,
  loading: false,
  busy: false,
  refreshingFeedId: null,
  fullTextLoadingId: null,
  toast: null,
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
      const [feeds, articles, notes, clippings] = await Promise.all([
        listFeeds(),
        listArticles(),
        listNotes(),
        listClippings(),
      ]);
      // Reuse a snapshot when the article set and clustering settings are
      // unchanged; otherwise show the list first and cluster in the background
      // so first paint is never blocked by ~1.5s of CPU work.
      const cachedTopics = loadTopicsFromSnapshot(articles, settings);
      set({
        feeds,
        articles,
        notes,
        clippings,
        settings,
        topics: cachedTopics ?? [],
        ...(cleanedUp > 0 ? { toast: `已按保留策略清理 ${cleanedUp} 篇旧文章` } : {}),
      });
      applyTheme(settings.theme);
      if (cachedTopics) return;

      void (async () => {
        try {
          const { topics } = await reclusterAll(settings, articles);
          // A refresh may have replaced the list while clustering was running.
          if (useAppStore.getState().articles !== articles) return;
          saveTopicsToSnapshot(topics, articles, settings);
          set({ topics });
        } catch (error) {
          set({ toast: `话题归集失败：${errorText(error)}` });
        }
      })();
    } catch (error) {
      set({ toast: `初始化失败：${errorText(error)}` });
    } finally {
      set({ loading: false });
    }
  },

  setPage: (page) => {
    // Leaving the feed manager means the user is no longer waiting on the
    // verification window; stop polling so it cannot outlive the interaction.
    if (page !== "feeds") verificationController?.abort();
    set({ page });
  },
  setFavoriteTab: (favoriteTab) => set({ favoriteTab }),
  setFilter: (filter) =>
    set({ activeFilter: filter, selectedArticleId: null, unreadSessionReadIds: new Set<string>() }),
  selectArticle: (id) => {
    set({ selectedArticleId: id });
    if (!id) return;
    // Keep articles opened in the current unread session visible until the
    // user re-enters the unread filter, so the list does not jump away.
    if (get().activeFilter.type === "unread") {
      set({ unreadSessionReadIds: new Set(get().unreadSessionReadIds).add(id) });
    }
    const article = get().articles.find((item) => item.id === id);
    if (!article) {
      // Search can surface articles outside the loaded list window.
      void getArticle(id)
        .then((found) => {
          if (!found || get().articles.some((item) => item.id === found.id)) return;
          set({ articles: [found, ...get().articles] });
          if (found.isRead) return;
          return setArticleRead(found.id, true).then(() => {
            set({
              articles: get().articles.map((item) =>
                item.id === found.id ? { ...item, isRead: 1 } : item,
              ),
              topics: patchTopicArticles(get().topics, new Set([found.id]), { isRead: 1 }),
            });
          });
        })
        .catch((error) => set({ toast: `打开文章失败：${errorText(error)}` }));
      return;
    }
    // Opening an article marks it read; manual "mark unread" stays available.
    if (!article.isRead) {
      void setArticleRead(id, true)
        .then(() => {
          set({
            articles: get().articles.map((item) =>
              item.id === id ? { ...item, isRead: 1 } : item,
            ),
            topics: patchTopicArticles(get().topics, new Set([id]), { isRead: 1 }),
          });
        })
        .catch((error) => set({ toast: `标记已读失败：${errorText(error)}` }));
    }
  },

  loadFullText: async (id, force = false) => {
    const article = get().articles.find((item) => item.id === id);
    if (!article || !article.link || article.audioUrl) return;
    if (get().fullTextLoadingId === id) return;

    const RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
    if (!force && article.fullContentHtml) return;
    // A legacy cache holding plain text only must be re-fetched to obtain HTML.
    const isLegacyTextOnly = Boolean(article.fullContent) && !article.fullContentHtml;
    if (
      !force &&
      !isLegacyTextOnly &&
      article.fullContentFetchedAt > 0 &&
      Date.now() - article.fullContentFetchedAt < RETRY_AFTER_MS
    ) return;

    set({ fullTextLoadingId: id });
    try {
      const { fetchFullText, cacheFullText } = await import("../features/articles/fullTextService");
      const result = await fetchFullText(article);
      if (result.status !== "ok") {
        set({ toast: `全文抓取失败：${result.message ?? "未能提取到正文"}` });
        return;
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
    } catch (error) {
      set({ toast: `全文抓取失败：${errorText(error)}` });
    } finally {
      set({ fullTextLoadingId: null });
    }
  },

  toggleTopic: (id) => set({ expandedTopicId: get().expandedTopicId === id ? null : id }),

  refreshAll: async () => {
    if (refreshInFlight) return;
    const { feeds } = get();
    if (feeds.length === 0) {
      set({ toast: "还没有订阅源，先添加一个吧" });
      return;
    }
    refreshInFlight = true;
    set({ busy: true, refreshingFeedId: null, reports: [] });
    const reports: RefreshReport[] = [];
    const settings = get().settings;
    let topics = get().topics;
    try {
      for (const feed of feeds) {
        let result;
        try {
          result = await refreshFeed(feed);
        } catch (error) {
          result = { added: 0, duplicates: 0, total: 0, error: errorText(error) };
        }
        const lastError = result.error ?? null;
        if (feed.lastError !== lastError) {
          await updateFeed(feed.id, { lastError });
          set({ feeds: get().feeds.map((item) => item.id === feed.id ? { ...item, lastError } : item) });
        }
        reports.push({ feedTitle: feed.title, added: result.added, duplicates: result.duplicates, error: result.error });
        set({ reports: [...reports] });
        if (result.added > 0) {
          const freshArticles = await listArticles();
          const newOnes = freshArticles.filter(
            (a) => a.feedId === feed.id && !get().articles.some((old) => old.id === a.id),
          );
          for (const article of newOnes) {
            const decision = await clusterArticle(article, settings, topics);
            topics = decision.topics;
          }
        }
      }
      // Incremental clustering never folds topics that only look alike after
      // both halves arrive; run the same consolidation pass as full recluster.
      if (reports.some((report) => report.added > 0)) {
        topics = consolidateTopics(topics, settings);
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
        topics,
        toast: failed.length > 0
          ? `${failed.length} 个源更新失败：${failed[0].error}`
          : `已更新 ${reports.length} 个订阅源，新增 ${totalAdded} 篇文章`,
      });
      saveTopicsToSnapshot(topics, articles, settings);
    } catch (error) {
      set({ toast: `刷新失败：${errorText(error)}` });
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
      let topics = get().topics;
      if (result.added > 0) {
        const settings = get().settings;
        const fresh = await listArticles();
        const newOnes = fresh.filter((a) => a.feedId === id && !get().articles.some((old) => old.id === a.id));
        for (const article of newOnes) {
          const decision = await clusterArticle(article, settings, topics);
          topics = decision.topics;
        }
      }
      if (result.added > 0) {
        topics = consolidateTopics(topics, get().settings);
      }
      const [articles, feeds] = await Promise.all([listArticles(), listFeeds()]);
      set({
        articles,
        feeds,
        topics,
        toast: result.error
          ? `${feed.title} 更新失败：${result.error}`
          : `${feed.title}：新增 ${result.added} 篇，重复 ${result.duplicates} 篇`,
      });
      saveTopicsToSnapshot(topics, articles, get().settings);
    } catch (error) {
      set({ toast: `刷新失败：${errorText(error)}` });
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
    verifyingFeedId = id;
    try {
      const siteUrl = new URL(feed.url).origin;
      await openVerificationWindow(siteUrl, feed.url);
      set({ toast: "已在单独窗口打开站点，请完成验证；完成后会自动抓取（切换页面会取消等待）" });

      // Poll for the verified feed captured by the in-app browser.
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await delay(2000, controller.signal);
        if (controller.signal.aborted) return;
        if (await isFeedVerified(feed.url)) {
          set({ toast: "验证成功，正在抓取文章…" });
          await closeVerificationWindow().catch(() => undefined);
          await get().refreshOne(id);
          return;
        }
      }
      set({ toast: "等待验证超时，请确认已在弹出窗口完成验证后，再点一次盾牌按钮" });
    } catch (error) {
      if (!controller.signal.aborted) {
        set({ toast: `验证失败：${errorText(error)}` });
      }
    } finally {
      if (verificationController === controller) {
        verificationController = null;
        verifyingFeedId = null;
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
      set({ feeds: await listFeeds(), toast: "订阅源已添加" });
      // Bounded wait for an unrelated refresh; never spin forever on a slow
      // feed, and tell the user to retry instead of silently dropping it.
      const deadline = Date.now() + 3000;
      while (refreshInFlight && Date.now() < deadline) {
        await delay(100);
      }
      if (refreshInFlight) {
        set({ toast: "订阅源已添加；当前正在刷新其他源，请稍后手动刷新" });
        return;
      }
      await get().refreshOne(id);
    } catch (error) {
      set({ toast: `添加订阅源失败：${errorText(error)}` });
    }
  },

  setFeedFolder: async (id, folder) => {
    try {
      await updateFeed(id, { folder });
      set({ feeds: await listFeeds(), toast: folder ? `已移入分组「${folder}」` : "已移出分组" });
    } catch (error) {
      set({ toast: `移动分组失败：${errorText(error)}` });
    }
  },

  setFeedCollapsed: async (id, collapsed) => {
    try {
      await updateFeed(id, { collapsedInList: collapsed });
      set({
        feeds: await listFeeds(),
        toast: collapsed ? "该订阅源已在文章列表中折叠" : "该订阅源已在文章列表中展开",
      });
    } catch (error) {
      set({ toast: `更新列表折叠设置失败：${errorText(error)}` });
    }
  },

  deleteFeed: async (id) => {
    if (verifyingFeedId === id) verificationController?.abort();
    try {
      await repoDeleteFeed(id);
      const current = get().activeFilter;
      const nextFilter: ArticleFilter =
        current.type === "feed" && current.id === id ? { type: "all" } : current;
      const deletedArticleIds = new Set(
        get().articles.filter((article) => article.feedId === id).map((article) => article.id),
      );
      const topics = get().topics
        .map((topic) => ({
          ...topic,
          articles: topic.articles.filter((article) => !deletedArticleIds.has(article.id)),
        }))
        .filter((topic) => topic.articles.length > 0);
      set({
        feeds: await listFeeds(),
        articles: await listArticles(),
        topics,
        notes: await listNotes(),
        activeFilter: nextFilter,
        toast: "订阅源已删除",
      });
      persistCurrentTopics();
    } catch (error) {
      set({ toast: `删除订阅源失败：${errorText(error)}` });
    }
  },

  importFeedsFromOpml: async (xml) => {
    try {
      const count = await importOpml(xml);
      set({ feeds: await listFeeds(), toast: `已从 OPML 导入 ${count} 个订阅源` });
    } catch (error) {
      set({ toast: `OPML 导入失败：${errorText(error)}` });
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
        topics: patchTopicArticles(get().topics, new Set([id]), { isRead: next }),
        unreadSessionReadIds: retained,
      });
    } catch (error) {
      set({ toast: `标记已读失败：${errorText(error)}` });
    }
  },

  markTopicAsRead: async (topicId, keepArticleId) => {
    const topic = get().topics.find((item) => item.id === topicId);
    if (!topic) return;
    const targets = topic.articles.filter(
      (article) => article.id !== keepArticleId && !article.isRead,
    );
    if (targets.length === 0) return;

    try {
      await Promise.all(targets.map((article) => setArticleRead(article.id, true)));
      const retained = new Set(get().unreadSessionReadIds);
      if (get().activeFilter.type === "unread") {
        targets.forEach((article) => retained.add(article.id));
      }
      const targetIds = new Set(targets.map((article) => article.id));
      set({
        articles: get().articles.map((article) =>
          targetIds.has(article.id) ? { ...article, isRead: 1 } : article,
        ),
        topics: patchTopicArticles(get().topics, targetIds, { isRead: 1 }),
        unreadSessionReadIds: retained,
      });
    } catch (error) {
      set({ toast: `标记话题已读失败：${errorText(error)}` });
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
        topics: patchTopicArticles(get().topics, new Set([id]), { isStarred: next }),
      });
    } catch (error) {
      set({ toast: `收藏失败：${errorText(error)}` });
    }
  },

  addNote: async (articleId, quote) => {
    const text = quote.trim();
    if (!text) return;
    try {
      await insertNote({ id: makeId("n_"), articleId, quote: text, createdAt: Date.now() });
      set({ notes: await listNotes(), toast: "已保存为笔记" });
    } catch (error) {
      set({ toast: `笔记保存失败：${errorText(error)}` });
    }
  },

  deleteNote: async (id) => {
    try {
      await deleteNote(id);
      set({ notes: get().notes.filter((note) => note.id !== id), toast: "笔记已删除" });
    } catch (error) {
      set({ toast: `笔记删除失败：${errorText(error)}` });
    }
  },

  addClipping: async (clipping) => {
    try {
      await insertClipping(clipping);
      set({
        clippings: [clipping, ...get().clippings],
        toast: "已保存到剪藏",
      });
    } catch (error) {
      set({ toast: `剪藏保存失败：${errorText(error)}` });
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
        toast: "剪藏已删除",
      });
    } catch (error) {
      set({ toast: `剪藏删除失败：${errorText(error)}` });
    }
  },

  openNote: async (id) => {
    const note = get().notes.find((item) => item.id === id);
    if (!note) return;
    try {
      const existing = get().articles.find((item) => item.id === note.articleId);
      const article = existing ?? await getArticle(note.articleId);
      if (!article) {
        set({ notes: await listNotes(), toast: "这篇原文已被删除" });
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
      set({ toast: `打开原文失败：${errorText(error)}` });
    }
  },

  setStrength: async (strength) => {
    const settings = {
      ...get().settings,
      aggregationStrength: strength,
      ...STRENGTH_PRESETS[strength],
    };
    set({ busy: true });
    try {
      await saveSettings(settings);
      set({ settings });
      const result = await reclusterAll(settings, get().articles);
      set({
        topics: result.topics,
        toast: `已按${strength === "aggressive" ? "激进" : strength === "normal" ? "标准" : "保守"}强度重新归集：${result.topics.length} 个话题`,
      });
      saveTopicsToSnapshot(result.topics, get().articles, settings);
    } catch (error) {
      set({ toast: `重新归集失败：${errorText(error)}` });
    } finally {
      set({ busy: false });
    }
  },

  setTimeWindow: async (hours) => {
    const settings = { ...get().settings, timeWindowHours: hours };
    set({ busy: true });
    try {
      await saveSettings(settings);
      set({ settings });
      const result = await reclusterAll(settings, get().articles);
      set({ topics: result.topics, toast: `时间窗已设为 ${hours} 小时` });
      saveTopicsToSnapshot(result.topics, get().articles, settings);
    } catch (error) {
      set({ toast: `重新归集失败：${errorText(error)}` });
    } finally {
      set({ busy: false });
    }
  },

  setTheme: async (theme) => {
    const settings = { ...get().settings, theme };
    try {
      await saveSettings(settings);
      applyTheme(theme);
      set({ settings });
    } catch (error) {
      set({ toast: `主题设置失败：${errorText(error)}` });
    }
  },

  setConvertTraditional: async (enabled) => {
    const settings = { ...get().settings, convertTraditional: enabled };
    try {
      await saveSettings(settings);
      set({ settings, toast: enabled ? "已开启繁体转简体显示" : "已恢复原文显示" });
    } catch (error) {
      set({ toast: `设置繁体转换失败：${errorText(error)}` });
    }
  },

  setAutoRefreshMinutes: async (minutes) => {
    const settings = { ...get().settings, autoRefreshMinutes: minutes };
    try {
      await saveSettings(settings);
      set({ settings, toast: minutes === 0 ? "已关闭自动刷新" : `已设置为每 ${minutes} 分钟自动刷新` });
    } catch (error) {
      set({ toast: `设置自动刷新失败：${errorText(error)}` });
    }
  },

  setTranslationEnabled: async (enabled) => {
    const settings = { ...get().settings, translationEnabled: enabled };
    try {
      await saveSettings(settings);
      set({ settings });
    } catch (error) {
      set({ toast: `翻译设置失败：${errorText(error)}` });
    }
  },

  setTranslationEngine: async (engine) => {
    const settings = { ...get().settings, translationEngine: engine };
    try {
      await saveSettings(settings);
      set({ settings });
    } catch (error) {
      set({ toast: `翻译引擎设置失败：${errorText(error)}` });
    }
  },

  setRetentionDays: async (days) => {
    const settings = { ...get().settings, retentionDays: days };
    try {
      await saveSettings(settings);
      set({
        settings,
        toast: days > 0 ? `自动清理已开启：只保留最近 ${days} 天` : "自动清理已关闭",
      });
    } catch (error) {
      set({ toast: `保留策略保存失败：${errorText(error)}` });
    }
  },

  cleanupArticlesNow: async () => {
    set({ busy: true });
    try {
      const removed = await cleanupArticles(get().settings.retentionDays);
      const [articles, notes] = await Promise.all([listArticles(), listNotes()]);
      const alive = new Set(articles.map((article) => article.id));
      const topics = get().topics
        .map((topic) => ({
          ...topic,
          articles: topic.articles.filter((article) => alive.has(article.id)),
        }))
        .filter((topic) => topic.articles.length > 0);
      const selected = get().selectedArticleId;
      set({
        articles,
        notes,
        topics,
        selectedArticleId: selected && alive.has(selected) ? selected : null,
        toast: removed > 0 ? `已清理 ${removed} 篇文章` : "没有符合条件的文章",
      });
      persistCurrentTopics();
    } catch (error) {
      set({ toast: `清理失败：${errorText(error)}` });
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
        toast: `备份已导入：${summary.feeds} 个订阅源、${summary.articles} 篇文章、${summary.notes} 条笔记、${summary.clippings} 条剪藏`,
      });
    } catch (error) {
      set({ toast: `导入备份失败：${errorText(error)}` });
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
      set({ settings, toast: "翻译引擎配置已保存" });
    } catch (error) {
      set({ toast: `翻译配置保存失败：${errorText(error)}` });
    }
  },

  saveTranslationKey: async (key) => {
    try {
      await saveTranslationApiKey(key.trim());
      set({ toast: key.trim() ? "翻译 API Key 已保存到系统钥匙串" : "翻译 API Key 已清除" });
    } catch (error) {
      set({ toast: `保存翻译 API Key 失败：${errorText(error)}` });
    }
  },

  clearTranslationKey: async () => {
    try {
      await deleteTranslationApiKey();
      set({ toast: "翻译 API Key 已清除" });
    } catch (error) {
      set({ toast: `清除翻译 API Key 失败：${errorText(error)}` });
    }
  },

  splitArticleFromTopic: async (topicId, articleId) => {
    const topic = get().topics.find((item) => item.id === topicId);
    if (!topic) return;
    const remaining = { ...topic, articles: topic.articles.filter((article) => article.id !== articleId) };
    try {
      const saved = remaining.isManual === 0 ? await saveManualTopic(remaining) : remaining;
      await removeArticleFromTopic(topicId, articleId);
      set({
        topics: get().topics
          .map((item) => item.id === topicId ? { ...saved, articles: remaining.articles } : item)
          .filter((item) => item.articles.length > 0),
        toast: "文章已从话题中移出，其余文章已保存为手动话题",
      });
      persistCurrentTopics();
    } catch (error) {
      set({ toast: `移出文章失败：${errorText(error)}` });
    }
  },

  mergeTopicInto: async (sourceId, targetId) => {
    const topics = get().topics;
    const source = topics.find((item) => item.id === sourceId);
    const target = topics.find((item) => item.id === targetId);
    if (!source || !target || source.id === target.id) return;
    try {
      const combined = Array.from(
        new Map([...source.articles, ...target.articles].map((article) => [article.id, article])).values(),
      );
      const merged = await saveManualTopic({
        ...target,
        label: target.label || source.label,
        articles: combined,
      });
      if (source.isManual === 1) await deleteTopic(sourceId);
      set({
        topics: topics
          .filter((item) => item.id !== sourceId)
          .map((item) => item.id === targetId ? merged : item),
        toast: "话题已合并并保存为手动话题",
      });
      persistCurrentTopics();
    } catch (error) {
      set({ toast: `合并话题失败：${errorText(error)}` });
    }
  },

  removeTopic: async (topicId) => {
    const topic = get().topics.find((item) => item.id === topicId);
    if (!topic) return;
    try {
      if (topic.isManual === 1) await deleteTopic(topicId);
      set({
        topics: get().topics.filter((item) => item.id !== topicId),
        toast: topic.isManual === 1 ? "话题已解散" : "自动话题已从本次会话解散，重启后会重新归集",
      });
      persistCurrentTopics();
    } catch (error) {
      set({ toast: `解散话题失败：${errorText(error)}` });
    }
  },

  showToast: (message) => set({ toast: message }),
  clearToast: () => set({ toast: null }),
}));

let themeMediaQuery: MediaQueryList | null = null;
let themeMediaListener: (() => void) | null = null;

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

function persistCurrentTopics() {
  const state = useAppStore.getState();
  saveTopicsToSnapshot(state.topics, state.articles, state.settings);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
