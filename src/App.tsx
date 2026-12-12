import { useEffect, useMemo, useState } from "react";
import { Rss, Settings as SettingsIcon, Star, ChevronDown, ChevronRight, Folder, Inbox, NotebookPen, ListFilter, Search, X } from "lucide-react";
import { useAppStore } from "./store/useAppStore";
import { leaveArticle, useArticleHistory } from "./features/articles/readerHistory";
import type { ArticleFilter } from "./types";
import { cn } from "./lib/cn";
import { ArticleList } from "./features/articles/ArticleList";
import { searchArticles, type SearchHit } from "./features/articles/searchRepo";
import { ArticleReader } from "./features/articles/ArticleReader";
import { FeedManager } from "./features/feeds/FeedManager";
import { SettingsPanel } from "./features/settings/SettingsPanel";
import { NotesView } from "./features/notes/NotesView";
import { FavoritesView } from "./features/favorites/FavoritesView";
import { ClippingEditor } from "./features/clippings/ClippingEditor";
import { subscribeShare, type ClippingDraft } from "./features/clippings/shareCapture";
import { clippingFromDeepLink, parseClipDeepLink } from "./features/clippings/deepLink";
import { subscribeBridgeClip } from "./lib/clipBridge";
import { isTauri } from "./lib/db";

/** Save every valid `foxnest://clip` link and show the clippings. */
function handleClipUrls(urls: string[]): void {
  const store = useAppStore.getState();
  let saved = 0;
  for (const raw of urls) {
    const payload = parseClipDeepLink(raw);
    if (!payload) continue;
    void store.addClipping(clippingFromDeepLink(payload));
    saved += 1;
  }
  if (saved === 0) return;
  store.setPage("favorites");
  store.setFavoriteTab("clippings");
}
import { PodcastPlayer } from "./features/podcast/PodcastPlayer";
import { usePlayerStore } from "./features/podcast/playerStore";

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
  const clearToast = useAppStore((s) => s.clearToast);
  const autoRefreshMinutes = useAppStore((s) => s.settings.autoRefreshMinutes);
  const unreadSessionReadIds = useAppStore((s) => s.unreadSessionReadIds);
  const hasPlayer = usePlayerStore((s) => Boolean(s.episode));

  const unreadCount = useMemo(
    () =>
      articles.filter(
        (a) => !a.isRead || (activeFilter.type === "unread" && unreadSessionReadIds.has(a.id)),
      ).length,
    [articles, activeFilter.type, unreadSessionReadIds],
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const searchTerm = searchQuery.trim();
  const searchActive = searchTerm.length >= 2;
  const searchResults = useMemo(() => (searchHits ?? []).map((hit) => hit.article), [searchHits]);
  const searchSnippets = useMemo(
    () => Object.fromEntries((searchHits ?? []).map((hit) => [hit.article.id, hit.snippet])),
    [searchHits],
  );

  useEffect(() => {
    if (!searchActive) {
      setSearchHits(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void searchArticles(searchTerm)
        .then((hits) => {
          if (cancelled) return;
          setSearchHits(hits);
          setSearching(false);
        })
        .catch((error) => {
          if (cancelled) return;
          setSearchHits([]);
          setSearching(false);
          useAppStore.getState().showToast(`搜索失败：${error instanceof Error ? error.message : String(error)}`);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchActive, searchTerm]);

  useEffect(() => {
    let cancelled = false;
    const start = async () => {
      await initialize();
      // A `foxnest://clip` link that launched the app is waiting in Rust.
      // Drain it before the refresh below, which can take a while. Always
      // handle the result: the first caller drains the queue, and under
      // StrictMode that caller may already be unmounted.
      if (isTauri()) {
        const { invoke } = await import("@tauri-apps/api/core");
        const launchUrls = await invoke<string[]>("take_launch_clip_urls").catch((error) => {
          console.warn("读取启动链接失败", error);
          return [] as string[];
        });
        if (launchUrls.length > 0) handleClipUrls(launchUrls);
      }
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
    if (!isTauri()) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      const stop = await listen<string[]>("foxnest-clip-url", (event) => {
        handleClipUrls(event.payload);
      });
      if (cancelled) stop();
      else unlisten = stop;
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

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
    const timer = window.setTimeout(clearToast, 4000);
    return () => window.clearTimeout(timer);
  }, [toast, clearToast]);

  useEffect(() => {
    let cancelled = false;
    let listener: { unregister: () => void } | null = null;
    void subscribeShare((draft) => {
      setShareDraft(draft);
      useAppStore.getState().setPage("favorites");
      useAppStore.getState().setFavoriteTab("clippings");
    }).then((handle) => {
      if (cancelled) handle?.unregister();
      else listener = handle;
    });
    return () => {
      cancelled = true;
      listener?.unregister();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void subscribeBridgeClip((clipping) => {
      void useAppStore.getState().addClipping(clipping);
      useAppStore.getState().setPage("favorites");
      useAppStore.getState().setFavoriteTab("clippings");
    }).then((handle) => {
      if (cancelled) handle?.();
      else unlisten = handle;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const folderFeedIds = useMemo(() => {
    if (activeFilter.type !== "folder") return null;
    return new Set(feeds.filter((f) => f.folder === activeFilter.name).map((f) => f.id));
  }, [feeds, activeFilter]);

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
        default:
          return articles;
      }
    })();
    return [...filtered].sort((a, b) => b.publishedAt - a.publishedAt);
  }, [articles, activeFilter, folderFeedIds, unreadSessionReadIds]);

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
        正在加载 Foxnest…
      </div>
    );
  }

  return (
    <div className="app-shell flex flex-col overflow-hidden pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
      <header className="flex min-h-12 shrink-0 items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4 pt-[env(safe-area-inset-top)]">
        <button onClick={() => setPage("reader")} className="flex items-center gap-2 text-[15px] font-semibold">
          <img src="/icons/icon.svg" alt="" className="h-6 w-6 rounded-md" />
          <span>Foxnest</span>
        </button>
        <div className="ml-4 hidden gap-1 md:flex">
          <NavButton active={page === "reader"} onClick={() => setPage("reader")} icon={<Rss size={15} />} label="阅读" />
          <NavButton active={page === "notes"} onClick={() => setPage("notes")} icon={<NotebookPen size={15} />} label="笔记" />
          <NavButton active={page === "favorites"} onClick={() => setPage("favorites")} icon={<Star size={15} />} label="收藏" />
          <NavButton active={page === "feeds"} onClick={() => setPage("feeds")} icon={<Folder size={15} />} label="订阅源" />
          <NavButton active={page === "settings"} onClick={() => setPage("settings")} icon={<SettingsIcon size={15} />} label="设置" />
        </div>
        <div className="ml-auto flex items-center gap-1">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
            <input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onFocus={() => setPage("reader")}
              placeholder="搜索本地文章…"
              aria-label="搜索本地文章"
              className="w-32 rounded-md border border-[var(--border)] bg-[var(--surface)] py-1.5 pl-8 pr-7 text-xs outline-none focus:border-[var(--accent)] sm:w-56"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
                aria-label="清除搜索"
              >
                <X size={13} />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setFiltersOpen((value) => !value)}
            className="rounded-md p-2 text-[var(--muted)] hover:bg-[var(--accent-soft)] md:hidden"
            aria-label="筛选订阅源"
          >
            <ListFilter size={18} />
          </button>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-hidden">
        {page === "reader" && (
          <div className="relative flex h-full">
            {filtersOpen && (
              <button
                type="button"
                className="fixed inset-0 z-40 bg-black/30 md:hidden"
                onClick={() => setFiltersOpen(false)}
                aria-label="关闭筛选"
              />
            )}
            <aside className={cn(
              "fixed inset-y-0 left-0 z-50 w-72 overflow-y-auto border-r border-[var(--border)] bg-[var(--surface)] pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-2xl md:static md:z-auto md:w-44 md:translate-x-0 md:py-3 md:shadow-none",
              filtersOpen ? "translate-x-0" : "-translate-x-full",
            )}>
              <p className="px-3 pb-2 text-[11px] font-medium uppercase tracking-wide text-[var(--muted)]">筛选</p>
              <SideItem
                active={activeFilter.type === "all"}
                onClick={() => chooseFilter({ type: "all" })}
                icon={<Rss size={13} />}
                label="全部文章"
              />
              <SideItem
                active={activeFilter.type === "unread"}
                onClick={() => chooseFilter({ type: "unread" })}
                icon={<Inbox size={13} />}
                label="未读文章"
                count={unreadCount}
              />
              <SideItem
                active={activeFilter.type === "starred"}
                onClick={() => chooseFilter({ type: "starred" })}
                icon={<Star size={13} />}
                label="已收藏"
              />

              <p className="mt-4 px-3 pb-2 text-[11px] font-medium uppercase tracking-wide text-[var(--muted)]">订阅源</p>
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
                        title={collapsed ? "展开分组" : "收起分组"}
                      >
                        {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                      </button>
                      <button
                        onClick={() => chooseFilter({ type: "folder", name })}
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-1.5 truncate py-1.5 pr-3 text-left text-xs",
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
              {searchActive && (
                <p className="shrink-0 border-b border-[var(--border)] px-4 py-2 text-[11px] text-[var(--muted)]">
                  {searching ? "搜索中…" : `找到 ${searchResults.length} 篇匹配「${searchTerm}」的文章`}
                </p>
              )}
              <div className="min-h-0 flex-1">
                <ArticleList
                  articles={searchActive ? searchResults : visibleArticles}
                  collapseFeeds={!searchActive}
                  snippets={searchActive ? searchSnippets : undefined}
                  emptyText={searchActive ? (searching ? "搜索中…" : "没有匹配的文章") : undefined}
                />
              </div>
            </div>

            <div className={cn("min-w-0 flex-1", selectedArticleId ? "block" : "hidden md:block")}>
              <ArticleReader queue={searchActive ? searchResults : visibleArticles} onBack={() => leaveArticle(() => selectArticle(null))} />
            </div>
          </div>
        )}
        {page === "notes" && <NotesView />}
        {page === "favorites" && <FavoritesView />}
        {page === "feeds" && <FeedManager />}
        {page === "settings" && <SettingsPanel />}
      </main>

      <nav className={cn("fixed inset-x-0 bottom-0 flex items-stretch justify-around border-t border-[var(--border)] bg-[var(--surface)] pb-[env(safe-area-inset-bottom)] md:hidden", filtersOpen ? "z-30" : "z-40")}>
        <MobileNavButton active={page === "reader"} onClick={() => setPage("reader")} icon={<Rss size={18} />} label="阅读" />
        <MobileNavButton active={page === "notes"} onClick={() => setPage("notes")} icon={<NotebookPen size={18} />} label="笔记" />
        <MobileNavButton active={page === "favorites"} onClick={() => setPage("favorites")} icon={<Star size={18} />} label="收藏" />
        <MobileNavButton active={page === "feeds"} onClick={() => setPage("feeds")} icon={<Folder size={18} />} label="订阅源" />
        <MobileNavButton active={page === "settings"} onClick={() => setPage("settings")} icon={<SettingsIcon size={18} />} label="设置" />
      </nav>

      <PodcastPlayer />

      <ClippingEditor draft={shareDraft} onClose={() => setShareDraft(null)} />

      {toast && (
        <div className={cn(
          "pointer-events-none fixed left-1/2 z-50 -translate-x-1/2 rounded-md bg-[var(--text)] px-4 py-2 text-xs text-[var(--surface)] shadow-lg",
          hasPlayer
            ? "bottom-[calc(8.25rem+env(safe-area-inset-bottom))] md:bottom-20"
            : "bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-5",
        )}>
          {toast}
        </div>
      )}
    </div>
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
        "flex w-full items-center gap-1.5 truncate py-1.5 pr-3 text-left text-xs",
        indent ? "pl-7" : "pl-3",
        active ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "hover:bg-[var(--accent-soft)]/50",
      )}
    >
      {icon}
      <span className="truncate">{label}</span>
      {count !== undefined && count > 0 && (
        <span className="ml-auto shrink-0 rounded-full bg-[var(--border)] px-1.5 text-[10px] tabular-nums text-[var(--muted)]">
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
        "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
        active ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--muted)] hover:bg-[var(--accent-soft)]/50",
      )}
    >
      {icon} {label}
    </button>
  );
}
