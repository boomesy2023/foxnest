import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Rss, Settings as SettingsIcon, Star, ChevronDown, ChevronRight, Folder, Inbox, ListFilter, Database, BookOpen, X } from "lucide-react";
import { useAppStore } from "./store/useAppStore";
import { leaveArticle, useArticleHistory } from "./features/articles/readerHistory";
import { isReadingInProgress } from "./features/articles/readingProgress";
import type { Article, ArticleFilter } from "./types";
import { cn } from "./lib/cn";
import { ArticleList } from "./features/articles/ArticleList";
import { FloatingSearchButton } from "./features/search/FloatingSearchButton";
import { useSearchShortcut } from "./features/search/useSearchShortcut";
import { ArticleReader } from "./features/articles/ArticleReader";
import { subscribeShare, type ClippingDraft } from "./features/clippings/shareCapture";
import { isTauri } from "./lib/db";
import { PodcastPlayer } from "./features/podcast/PodcastPlayer";
import { usePlayerStore } from "./features/podcast/playerStore";
import { isErrorToast, toastDurationMs } from "./lib/toast";
import { provider as automation } from "@foxnest/automation";
import { t } from "./i18n";

// Non-default pages and on-demand overlays are split into separate chunks so
// the reader shell stays small on first paint.
const FavoritesView = lazy(() => import("./features/favorites/FavoritesView").then((m) => ({ default: m.FavoritesView })));
const FeedManager = lazy(() => import("./features/feeds/FeedManager").then((m) => ({ default: m.FeedManager })));
const DataDashboard = lazy(() => import("./features/data/DataDashboard").then((m) => ({ default: m.DataDashboard })));
const SettingsPanel = lazy(() => import("./features/settings/SettingsPanel").then((m) => ({ default: m.SettingsPanel })));
const AccountLoginPage = lazy(() => import("./features/account/accountSlot").then((m) => ({ default: m.AccountLoginPage })));
const SearchPanel = lazy(() => import("./features/search/SearchPanel").then((m) => ({ default: m.SearchPanel })));
const ClippingEditor = lazy(() => import("./features/clippings/ClippingEditor").then((m) => ({ default: m.ClippingEditor })));

export default function App() {
  const initialize = useAppStore((s) => s.initialize);
  const page = useAppStore((s) => s.page);
  const setPage = useAppStore((s) => s.setPage);
  const feeds = useAppStore((s) => s.feeds);
  const articles = useAppStore((s) => s.articles);
  const activeFilter = useAppStore((s) => s.activeFilter);
  const selectedArticleId = useAppStore((s) => s.selectedArticleId);
  const selectArticle = useAppStore((s) => s.selectArticle);
  useArticleHistory(selectedArticleId, () => selectArticle(null));
  const setFilter = useAppStore((s) => s.setFilter);
  const refreshAll = useAppStore((s) => s.refreshAll);
  const loading = useAppStore((s) => s.loading);
  const toast = useAppStore((s) => s.toast);
  const toastAction = useAppStore((s) => s.toastAction);
  const clearToast = useAppStore((s) => s.clearToast);
  const autoRefreshMinutes = useAppStore((s) => s.settings.autoRefreshMinutes);
  const unreadSessionReadIds = useAppStore((s) => s.unreadSessionReadIds);
  const hasPlayer = usePlayerStore((s) => Boolean(s.episode));
  automation.useAutoArchive();

  const unreadCount = useMemo(
    () =>
      articles.filter(
        (a) => !a.isRead || (activeFilter.type === "unread" && unreadSessionReadIds.has(a.id)),
      ).length,
    [articles, activeFilter.type, unreadSessionReadIds],
  );

  const [searchOpen, setSearchOpen] = useState(false);
  /** Result list kept as the reading queue after opening a search hit. */
  const [searchQueue, setSearchQueue] = useState<Article[] | null>(null);

  // Cmd/Ctrl+F opens the in-app search panel instead of the browser find bar.
  const openSearch = useCallback(() => setSearchOpen(true), []);
  useSearchShortcut(openSearch);

  const openSearchHit = (article: Article, queue: Article[]) => {
    setSearchQueue(queue);
    setSearchOpen(false);
    if (page !== "reader") setPage("reader");
    selectArticle(article.id);
  };

  // The Native Messaging host writes clippings straight to SQLite even while
  // this window is in the background. Poll lightly so they appear without a
  // reload; no-op on the web build where there is no host.
  useEffect(() => {
    if (!isTauri()) return;
    const timer = window.setInterval(() => {
      void useAppStore.getState().syncClippings();
    }, 4000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const start = async () => {
      await initialize();
      if (cancelled) return;
      const state = useAppStore.getState();
      if (state.settings.autoRefreshMinutes > 0 && state.feeds.length > 0 && !state.busy) {
        await refreshAll();
      }
    };
    void start();
    return () => {
      cancelled = true;
    };
  }, [initialize, refreshAll]);

  useEffect(() => {
    if (autoRefreshMinutes <= 0) return;
    const timer = window.setInterval(() => {
      const state = useAppStore.getState();
      if (!state.loading && !state.busy && state.feeds.length > 0) {
        void refreshAll();
      }
    }, autoRefreshMinutes * 60_000);
    return () => window.clearInterval(timer);
  }, [autoRefreshMinutes, refreshAll]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(clearToast, toastDurationMs(toast));
    return () => window.clearTimeout(timer);
  }, [toast, clearToast]);

  useEffect(() => {
    let cancelled = false;
    let listener: { unregister: () => void } | null = null;
    void subscribeShare((draft) => {
      setShareDraft(draft);
      useAppStore.getState().setPage("favorites");
    }).then((handle) => {
      if (cancelled) handle?.unregister();
      else listener = handle;
    });
    return () => {
      cancelled = true;
      listener?.unregister();
    };
  }, []);

  const folderFeedIds = useMemo(() => {
    if (activeFilter.type !== "folder") return null;
    return new Set(feeds.filter((f) => f.folder === activeFilter.name).map((f) => f.id));
  }, [feeds, activeFilter]);

  const continueArticles = useMemo(
    () => articles.filter((a) => isReadingInProgress(a.readingProgress)),
    [articles],
  );

  const visibleArticles = useMemo(() => {
    const filtered = (() => {
      switch (activeFilter.type) {
        case "unread":
          return articles.filter((a) => !a.isRead || unreadSessionReadIds.has(a.id));
        case "feed":
          return articles.filter((a) => a.feedId === activeFilter.id);
        case "folder":
          return articles.filter((a) => folderFeedIds?.has(a.feedId));
        case "starred":
          return articles.filter((a) => a.isStarred === 1);
        case "continue":
          return continueArticles;
        default:
          return articles;
      }
    })();
    return [...filtered].sort((a, b) => b.publishedAt - a.publishedAt);
  }, [articles, activeFilter, continueArticles, folderFeedIds, unreadSessionReadIds]);

  // Group feeds by folder for the sidebar. Feeds without a folder stay at top level.
  const groupedFeeds = useMemo(() => {
    const groups = new Map<string, typeof feeds>();
    const loose: typeof feeds = [];
    for (const feed of feeds) {
      if (feed.folder) {
        const list = groups.get(feed.folder) ?? [];
        list.push(feed);
        groups.set(feed.folder, list);
      } else {
        loose.push(feed);
      }
    }
    return { loose, groups: Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0])) };
  }, [feeds]);

  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [shareDraft, setShareDraft] = useState<ClippingDraft | null>(null);
  const chooseFilter = (filter: ArticleFilter) => {
    setFilter(filter);
    setFiltersOpen(false);
  };
  const toggleFolder = (name: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center text-[var(--muted)]">
        {t("正在加载 Foxnest…")}
      </div>
    );
  }

  return (
    <Suspense fallback={<div className="flex h-dvh items-center justify-center text-[var(--muted)]">{t("加载中…")}</div>}>
    <div className="app-shell flex flex-col overflow-hidden pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
      <header className="flex min-h-12 shrink-0 items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4 pt-[env(safe-area-inset-top)]">
        <button onClick={() => setPage("reader")} className="flex items-center gap-2 text-[15px] font-semibold">
          <img src="/icons/icon.svg" alt="" className="h-6 w-6 rounded-md" />
          <span>Foxnest</span>
        </button>
        <div className="ml-4 hidden gap-1 md:flex">
          <NavButton active={page === "reader"} onClick={() => setPage("reader")} icon={<Rss size={15} />} label={t("阅读")} />
          <NavButton active={page === "favorites"} onClick={() => setPage("favorites")} icon={<Star size={15} />} label={t("收藏")} />
          <NavButton active={page === "feeds"} onClick={() => setPage("feeds")} icon={<Folder size={15} />} label={t("订阅源")} />
          <NavButton active={page === "data"} onClick={() => setPage("data")} icon={<Database size={15} />} label={t("数据")} />
          <NavButton active={page === "settings" || page === "login"} onClick={() => setPage("settings")} icon={<SettingsIcon size={15} />} label={t("设置")} />
        </div>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setFiltersOpen((value) => !value)}
            className="rounded-md p-2 text-[var(--muted)] hover:bg-[var(--accent-soft)] md:hidden"
            aria-label={t("筛选订阅源")}
          >
            <ListFilter size={18} />
          </button>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-hidden">
        {page === "reader" && (
          <div className="relative mx-auto flex h-full w-full max-w-[1600px]">
            {filtersOpen && (
              <button
                type="button"
                className="fixed inset-0 z-40 bg-black/30 md:hidden"
                onClick={() => setFiltersOpen(false)}
                aria-label={t("关闭筛选")}
              />
            )}
            <aside className={cn(
              "fixed inset-y-0 left-0 z-50 w-72 overflow-y-auto border-r border-[var(--border)] bg-[var(--surface)] pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-2xl md:static md:z-auto md:w-44 md:translate-x-0 md:py-3 md:shadow-none",
              filtersOpen ? "translate-x-0" : "-translate-x-full",
            )}>
              <p className="px-3 pb-2 text-[13px] font-medium uppercase tracking-wide text-[var(--muted)]">{t("筛选")}</p>
              <SideItem
                active={activeFilter.type === "all"}
                onClick={() => chooseFilter({ type: "all" })}
                icon={<Rss size={13} />}
                label={t("全部文章")}
              />
              <SideItem
                active={activeFilter.type === "unread"}
                onClick={() => chooseFilter({ type: "unread" })}
                icon={<Inbox size={13} />}
                label={t("未读文章")}
                count={unreadCount}
              />
              <SideItem
                active={activeFilter.type === "starred"}
                onClick={() => chooseFilter({ type: "starred" })}
                icon={<Star size={13} />}
                label={t("已收藏")}
              />
              <SideItem
                active={activeFilter.type === "continue"}
                onClick={() => chooseFilter({ type: "continue" })}
                icon={<BookOpen size={13} />}
                label={t("继续阅读")}
                count={continueArticles.length}
              />

              <p className="mt-4 px-3 pb-2 text-[13px] font-medium uppercase tracking-wide text-[var(--muted)]">{t("订阅源")}</p>
              {groupedFeeds.loose.map((feed) => (
                <SideItem
                  key={feed.id}
                  active={activeFilter.type === "feed" && activeFilter.id === feed.id}
                  onClick={() => chooseFilter({ type: "feed", id: feed.id })}
                  label={feed.title}
                  indent
                />
              ))}
              {groupedFeeds.groups.map(([name, groupFeeds]) => {
                const collapsed = collapsedFolders.has(name);
                const folderActive = activeFilter.type === "folder" && activeFilter.name === name;
                return (
                  <div key={name}>
                    <div className="flex items-center">
                      <button
                        onClick={() => toggleFolder(name)}
                        className="ml-1 rounded p-1 text-[var(--muted)] hover:bg-[var(--accent-soft)]/50"
                        title={collapsed ? t("展开分组") : t("收起分组")}
                      >
                        {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                      </button>
                      <button
                        onClick={() => chooseFilter({ type: "folder", name })}
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-1.5 truncate py-1.5 pr-3 text-left text-[13px]",
                          folderActive ? "text-[var(--accent)]" : "text-[var(--muted)] hover:text-[var(--text)]",
                        )}
                      >
                        <Folder size={12} />
                        <span className="truncate">{name}</span>
                      </button>
                    </div>
                    {!collapsed && groupFeeds.map((feed) => (
                      <SideItem
                        key={feed.id}
                        active={activeFilter.type === "feed" && activeFilter.id === feed.id}
                        onClick={() => chooseFilter({ type: "feed", id: feed.id })}
                        label={feed.title}
                        indent
                      />
                    ))}
                  </div>
                );
              })}
            </aside>

            <div className={cn(
              "flex min-w-0 flex-1 flex-col border-[var(--border)] md:w-[320px] md:flex-none md:border-r",
              selectedArticleId && "hidden md:flex",
            )}>
              <div className="min-h-0 flex-1">
                <ArticleList
                  articles={visibleArticles}
                  collapseFeeds
                  onSelect={(id) => {
                    setSearchQueue(null);
                    selectArticle(id);
                  }}
                />
              </div>
            </div>

            <div className={cn("min-w-0 flex-1", selectedArticleId ? "block" : "hidden md:block")}>
              <ArticleReader
                queue={searchQueue && searchQueue.some((a) => a.id === selectedArticleId) ? searchQueue : visibleArticles}
                onBack={() => {
                  setSearchQueue(null);
                  leaveArticle(() => selectArticle(null));
                }}
              />
            </div>
          </div>
        )}
        {page === "favorites" && <FavoritesView />}
        {page === "feeds" && <FeedManager />}
        {page === "data" && <DataDashboard />}
        {page === "settings" && <SettingsPanel />}
        {page === "login" && <AccountLoginPage onClose={() => setPage("settings")} />}
      </main>

      <nav className={cn("fixed inset-x-0 bottom-0 flex items-stretch justify-around border-t border-[var(--border)] bg-[var(--surface)] pb-[env(safe-area-inset-bottom)] md:hidden", filtersOpen ? "z-30" : "z-40")}>
        <MobileNavButton active={page === "reader"} onClick={() => setPage("reader")} icon={<Rss size={18} />} label={t("阅读")} />
        <MobileNavButton active={page === "favorites"} onClick={() => setPage("favorites")} icon={<Star size={18} />} label={t("收藏")} />
        <MobileNavButton active={page === "feeds"} onClick={() => setPage("feeds")} icon={<Folder size={18} />} label={t("订阅源")} />
        <MobileNavButton active={page === "settings" || page === "data" || page === "login"} onClick={() => setPage("settings")} icon={<SettingsIcon size={18} />} label={t("设置")} />
      </nav>

      {page === "reader" && (
        <FloatingSearchButton onClick={() => setSearchOpen(true)} hasPlayer={hasPlayer} />
      )}

      <PodcastPlayer />

      {shareDraft && (
        <ClippingEditor draft={shareDraft} onClose={() => setShareDraft(null)} />
      )}

      {searchOpen && (
        <SearchPanel
          onClose={() => setSearchOpen(false)}
          onSelectArticle={openSearchHit}
        />
      )}

      {toast && (
        <div
          className={cn(
            "fixed left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-md bg-[var(--text)] px-4 py-2 text-xs text-[var(--surface)] shadow-lg",
            hasPlayer
              ? "bottom-[calc(8.25rem+env(safe-area-inset-bottom))] md:bottom-20"
              : "bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-5",
          )}
          role={isErrorToast(toast) ? "alert" : "status"}
          aria-live={isErrorToast(toast) ? "assertive" : "polite"}
        >
          <span className="min-w-0 break-words">{toast}</span>
          {toastAction && toastAction.toast === toast && (
            <button
              className="shrink-0 font-medium underline underline-offset-2 hover:opacity-80"
              onClick={toastAction.onClick}
            >
              {toastAction.label}
            </button>
          )}
          <button
            type="button"
            className="shrink-0 opacity-70 hover:opacity-100"
            aria-label={t("关闭提示")}
            onClick={clearToast}
          >
            <X size={13} />
          </button>
        </div>
      )}
    </div>
    </Suspense>
  );
}

function SideItem({
  active,
  onClick,
  icon,
  label,
  count,
  indent,
}: {
  active: boolean;
  onClick: () => void;
  icon?: React.ReactNode;
  label: string;
  count?: number;
  indent?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-1.5 truncate py-1.5 pr-3 text-left text-[13px]",
        indent ? "pl-7" : "pl-3",
        active ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "hover:bg-[var(--accent-soft)]/50",
      )}
    >
      {icon}
      <span className="truncate">{label}</span>
      {count !== undefined && count > 0 && (
        <span className="ml-auto shrink-0 rounded-full bg-[var(--border)] px-1.5 text-[11px] tabular-nums text-[var(--muted)]">
          {count}
        </span>
      )}
    </button>
  );
}

function MobileNavButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex min-w-14 flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium transition-colors",
        active ? "text-[var(--accent)]" : "text-[var(--muted)]",
      )}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function NavButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors",
        active ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--muted)] hover:bg-[var(--accent-soft)]/50",
      )}
    >
      {icon} {label}
    </button>
  );
}
