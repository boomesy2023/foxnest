import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Check, ChevronDown, ChevronRight, ChevronUp, Headphones, Pause, Play, Rss, Star } from "lucide-react";
import { useAppStore, type MarkReadMode } from "../../store/useAppStore";
import { cn } from "../../lib/cn";
import { displayText } from "../../lib/textDisplay";
import type { Article } from "../../types";
import { formatClock } from "../podcast/format";
import { usePlayerStore } from "../podcast/playerStore";
import { episodeFromArticle } from "../podcast/types";
import { provider as automation } from "@foxnest/automation";
import { filterScrollKey, getListScroll, setListScroll } from "./listScrollMemory";
import { isReadingInProgress } from "./readingProgress";
import { RecommendedFeedsPanel } from "../feeds/RecommendedFeedsPanel";
import { t } from "../../i18n";

function timeLabel(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const hour = 60 * 60 * 1000;
  if (diff < hour) return t("{v0} 分钟前", { v0: Math.max(1, Math.floor(diff / 60000)) });
  if (diff < 24 * hour) return t("{v0} 小时前", { v0: Math.floor(diff / hour) });
  if (diff < 7 * 24 * hour) return t("{v0} 天前", { v0: Math.floor(diff / (24 * hour)) });
  return new Date(timestamp).toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

// 横向滑动阈值：超过激活距离才接管手势，超过提交距离才切换已读状态。
const SWIPE_ACTIVATE = 8;
const SWIPE_COMMIT = 64;
const SWIPE_LIMIT = 120;

interface ArticleListProps {
  articles: Article[];
  emptyText?: string;
  onSelect?: (id: string) => void;
  /** 在混合时间流中把已开启折叠的订阅源收成一条可展开的分组行。 */
  collapseFeeds?: boolean;
  /** 搜索结果里用命中片段替换摘要，key 为文章 id。 */
  snippets?: Record<string, string>;
}

function ArticleRow({ article, active, onSelect, nested, snippet }: { article: Article; active: boolean; onSelect?: (id: string) => void; nested?: boolean; snippet?: string }) {
  const selectArticle = useAppStore((s) => s.selectArticle);
  const toggleRead = useAppStore((s) => s.toggleRead);
  const toggleStarred = useAppStore((s) => s.toggleStarred);
  const playingId = usePlayerStore((s) => s.episode?.id);
  const paused = usePlayerStore((s) => s.audio.paused);

  const [dragX, setDragX] = useState(0);
  const drag = useRef<{ id: number; x: number; y: number; horizontal: boolean; dx: number } | null>(null);
  const lastSwipeAt = useRef(0);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    // 桌面鼠标沿用点击按钮，不启用滑动手势。
    if (event.pointerType === "mouse") return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false, dx: 0 };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.id !== event.pointerId) return;
    const dx = event.clientX - state.x;
    const dy = event.clientY - state.y;
    if (!state.horizontal) {
      // 纵向滚动时不接管，避免和列表滚动冲突。
      if (Math.abs(dx) < SWIPE_ACTIVATE || Math.abs(dx) <= Math.abs(dy)) return;
      state.horizontal = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    state.dx = dx;
    setDragX(Math.max(-SWIPE_LIMIT, Math.min(SWIPE_LIMIT, dx)));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    drag.current = null;
    if (!state || state.id !== event.pointerId || !state.horizontal) return;
    // 滑动结束后短时间内抑制 click，避免误打开文章。
    lastSwipeAt.current = Date.now();
    if (Math.abs(state.dx) >= SWIPE_COMMIT) void toggleRead(article.id);
    setDragX(0);
  };

  const onPointerCancel = () => {
    drag.current = null;
    setDragX(0);
  };

  const committed = Math.abs(dragX) >= SWIPE_COMMIT;

  return (
    <div
      className={cn(
        "relative overflow-hidden border-b border-[var(--border)]",
        active ? "bg-[var(--accent-soft)]" : "",
      )}
      style={{ touchAction: "pan-y" }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClick={() => {
        if (Date.now() - lastSwipeAt.current < 350) return;
        if (onSelect) onSelect(article.id);
        else selectArticle(article.id);
      }}
    >
      {/* 滑动时露出的操作提示：左滑右滑都切换已读状态 */}
      <div
        className={cn(
          "absolute inset-0 flex items-center gap-2 bg-[var(--accent)] px-5 text-[13px] font-medium text-white transition-opacity",
          dragX < 0 ? "justify-end" : "justify-start",
          dragX === 0 ? "opacity-0" : committed ? "opacity-100" : "opacity-60",
        )}
      >
        <Check size={16} />
        {article.isRead ? t("标为未读") : t("标为已读")}
      </div>
      <div
        className={cn(
          "relative cursor-pointer py-4 pr-3",
          nested ? "pl-6" : "pl-4",
          active ? "bg-[var(--accent-soft)]" : nested ? "bg-transparent hover:bg-[var(--accent-soft)]/60" : "bg-[var(--surface)] hover:bg-[var(--accent-soft)]/50",
        )}
        style={{
          transform: `translateX(${dragX}px)`,
          transition: drag.current ? "none" : "transform 200ms ease-out",
        }}
      >
        <div className="min-w-0">
          <h3 className={cn(
            "line-clamp-2 text-[17px] leading-relaxed md:text-[18px]",
            article.isRead
              ? "font-normal text-[var(--muted)]"
              : "font-semibold text-[var(--text)]",
          )}>
            {displayText(article.title)}
          </h3>
          {snippet ? (
            <p className="mt-2 line-clamp-2 text-[13px] leading-relaxed text-[var(--muted)] md:text-[14px]">
              {displayText(snippet)}
            </p>
          ) : article.summary && (
            <p className="mt-2 line-clamp-2 text-[13px] leading-relaxed text-[var(--muted)] md:text-[14px]">
              {displayText(article.summary.replace(/\s+/g, " ").trim())}
            </p>
          )}
          <div className="mt-3 flex items-center justify-between gap-3">
            <div className={cn(
              "flex min-w-0 items-center gap-2 text-xs md:text-[13px]",
              article.isRead ? "text-[var(--muted)] opacity-70" : "text-[var(--muted)]",
            )}>
              <span className="truncate">{displayText(article.feedTitle)}</span>
              <span>·</span>
              <span className="shrink-0">{timeLabel(article.publishedAt)}</span>
              {article.audioUrl && (
                <>
                  <span>·</span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[var(--accent)]">
                    <Headphones size={12} />
                    {article.audioDurationSecs > 0 ? formatClock(article.audioDurationSecs) : t("播客")}
                  </span>
                </>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {article.audioUrl && (
                <button
                  title={playingId === article.id ? (paused ? t("继续播放") : t("暂停")) : t("播放这一期")}
                  onClick={(event) => {
                    event.stopPropagation();
                    const player = usePlayerStore.getState();
                    if (player.episode?.id === article.id) player.toggle();
                    else player.playEpisode(episodeFromArticle(article));
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded text-[var(--accent)] hover:bg-[var(--border)]"
                >
                  {playingId === article.id && !paused ? <Pause size={15} /> : <Play size={15} />}
                </button>
              )}
              <button
                title={article.isRead ? t("标为未读") : t("标为已读")}
                onClick={(event) => {
                  event.stopPropagation();
                  void toggleRead(article.id);
                }}
                className="flex h-8 w-8 items-center justify-center rounded hover:bg-[var(--border)]"
              >
                <Check size={15} className={article.isRead ? "text-[var(--accent)]" : ""} />
              </button>
              <button
                title={article.isStarred ? t("取消收藏") : t("收藏")}
                onClick={(event) => {
                  event.stopPropagation();
                  void toggleStarred(article.id);
                }}
                className="flex h-8 w-8 items-center justify-center rounded hover:bg-[var(--border)]"
              >
                <Star size={15} className={article.isStarred ? "fill-amber-400 text-amber-500" : ""} />
              </button>
            </div>
          </div>
          {isReadingInProgress(article.readingProgress) && (
            <div className="absolute bottom-0 left-0 h-[2px] bg-[var(--accent)]/80" style={{ width: `${Math.round(article.readingProgress * 100)}%` }} />
          )}
        </div>
      </div>
    </div>
  );
}

/** 订阅源折叠条：该源在当前混合时间流中的文章收成一行，可临时展开。 */
const KEEP_RECENT_COUNT = 5;

function FeedCollapseRow({
  feedTitle,
  members,
  expanded,
  onToggle,
  onMarkRead,
  selectedArticleId,
  onSelect,
}: {
  feedTitle: string;
  members: Article[];
  expanded: boolean;
  onToggle: () => void;
  onMarkRead: (mode: MarkReadMode) => void;
  selectedArticleId: string | null;
  onSelect?: (id: string) => void;
}) {
  const latest = members[0];
  const unread = members.filter((article) => !article.isRead).length;

  return (
    <div className="border-b border-[var(--border)]">
      <div
        className={cn(
          "flex w-full items-start gap-3 px-4 py-4 text-left",
          expanded
            ? "sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--accent-soft)]"
            : "hover:bg-[var(--accent-soft)]/50",
        )}
      >
        <button
          className="flex min-w-0 flex-1 items-start gap-3 text-left"
          onClick={onToggle}
          aria-expanded={expanded}
        >
          <span className="mt-1 shrink-0 text-[var(--accent)]">
            {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-2">
              <Rss size={15} className="mt-1 shrink-0 text-[var(--accent)]" />
              <h3 className="line-clamp-2 text-[16px] font-semibold leading-relaxed text-[var(--text)] md:text-[17px]">
                {displayText(feedTitle)}
              </h3>
            </div>
            {latest && (
              <p className="mt-1 line-clamp-1 text-[13px] leading-relaxed text-[var(--muted)]">
                {displayText(latest.title)}
              </p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted)] md:text-[13px]">
              <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--accent)]">
                {members.length} {t("篇文章")}
              </span>
              {unread > 0 && (
                <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--accent)]">
                  {unread} {t("未读")}
                </span>
              )}
              {latest && (
                <>
                  <span>·</span>
                  <span className="shrink-0">{timeLabel(latest.publishedAt)}</span>
                </>
              )}
            </div>
          </div>
        </button>
        {unread > 0 && (
          <button
            className="mt-0.5 flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs text-[var(--muted)] hover:bg-[var(--accent)]/15 hover:text-[var(--accent)]"
            title={t("把该订阅源当前所有未读标为已读")}
            onClick={() => onMarkRead({ type: "all" })}
          >
            <Check size={14} /> {t("全部已读")}
          </button>
        )}
      </div>
      {expanded && (
        <div className="ml-4 border-l-2 border-[var(--accent)]/50 bg-[var(--accent-soft)]/25">
          {unread > KEEP_RECENT_COUNT && (
            <button
              className="flex w-full items-center justify-center gap-1.5 border-b border-[var(--border)] py-2.5 text-xs text-[var(--muted)] hover:bg-[var(--accent-soft)]/60 hover:text-[var(--text)]"
              title={t("保留最近 {v0} 篇未读，把更早的未读标为已读", { v0: KEEP_RECENT_COUNT })}
              onClick={() => onMarkRead({ type: "keepRecent", keep: KEEP_RECENT_COUNT })}
            >
              <Check size={13} /> {t("清除较早的未读（保留最近")} {KEEP_RECENT_COUNT} {t("篇）")}
            </button>
          )}
          {members.map((article) => (
            <ArticleRow
              key={article.id}
              article={article}
              active={selectedArticleId === article.id}
              onSelect={onSelect}
              nested
            />
          ))}
          <button
            onClick={onToggle}
            className="flex w-full items-center justify-center gap-1.5 py-3 text-xs text-[var(--muted)] hover:bg-[var(--accent-soft)]/60 hover:text-[var(--text)]"
          >
            <ChevronUp size={13} /> {t("收起此订阅源")}
          </button>
        </div>
      )}
    </div>
  );
}

export function ArticleList({ articles, emptyText, onSelect, collapseFeeds, snippets }: ArticleListProps) {
  const selectedArticleId = useAppStore((s) => s.selectedArticleId);
  const activeFilter = useAppStore((s) => s.activeFilter);
  const feeds = useAppStore((s) => s.feeds);
  const markFeedRead = useAppStore((s) => s.markFeedRead);
  const [expandedFeeds, setExpandedFeeds] = useState<string[]>([]);

  // 展开前记录滚动位置，收起时恢复，避免折叠行收起后列表停在错位的深处。
  const scrollerRef = useRef<HTMLDivElement>(null);
  const expandScrollTop = useRef<Map<string, number>>(new Map());
  const pendingScrollTop = useRef<number | null>(null);

  const toggleFeed = (feedId: string) => {
    const isExpanded = expandedFeeds.includes(feedId);
    if (isExpanded) {
      pendingScrollTop.current = expandScrollTop.current.get(feedId) ?? null;
      expandScrollTop.current.delete(feedId);
    } else {
      expandScrollTop.current.set(feedId, scrollerRef.current?.scrollTop ?? 0);
    }
    setExpandedFeeds((ids) =>
      isExpanded ? ids.filter((id) => id !== feedId) : [...ids, feedId],
    );
  };

  // Restore the scroll offset for the active filter on mount and on filter
  // switches; save the previous filter's offset before switching away.
  const scrollKey = filterScrollKey(activeFilter);
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller) scroller.scrollTop = getListScroll(scrollKey);
    return () => {
      if (scroller) setListScroll(scrollKey, scroller.scrollTop);
    };
  }, [scrollKey]);

  // 在 DOM 因展开/收起重排后同步恢复滚动位置，用户不会看到跳动。
  useLayoutEffect(() => {
    if (pendingScrollTop.current !== null && scrollerRef.current) {
      scrollerRef.current.scrollTop = pendingScrollTop.current;
      pendingScrollTop.current = null;
    }
  }, [expandedFeeds]);

  const sorted = useMemo(() => {
    if (activeFilter.type === "continue") {
      return [...articles].sort((a, b) => b.readingProgress - a.readingProgress);
    }
    return [...articles].sort((a, b) => b.publishedAt - a.publishedAt);
  }, [articles, activeFilter.type]);

  const collapsedFeedIds = useMemo(
    () => new Set(feeds.filter((feed) => feed.collapsedInList).map((feed) => feed.id)),
    [feeds],
  );

  type ListRow =
    | { key: string; article: Article }
    | { key: string; feedId: string; feedTitle: string; articles: Article[] };

  const rows = useMemo<ListRow[]>(() => {
    const shouldCollapse = collapseFeeds && activeFilter.type !== "feed" && activeFilter.type !== "continue";
    const visible = automation.filterArticles(sorted);
    const feedArticles = new Map<string, Article[]>();
    if (shouldCollapse) {
      for (const article of visible) {
        if (!collapsedFeedIds.has(article.feedId)) continue;
        feedArticles.set(article.feedId, [...(feedArticles.get(article.feedId) ?? []), article]);
      }
    }

    const seen = new Set<string>();
    const result: ListRow[] = [];
    for (const article of visible) {
      const members = feedArticles.get(article.feedId);
      if (!members) {
        result.push({ key: article.id, article });
      } else if (!seen.has(article.feedId)) {
        seen.add(article.feedId);
        result.push({
          key: `feed:${article.feedId}`,
          feedId: article.feedId,
          feedTitle: article.feedTitle,
          articles: members,
        });
      }
    }
    return result;
  }, [activeFilter.type, collapseFeeds, collapsedFeedIds, sorted]);

  return (
    <section className="flex h-full min-h-0 flex-col">
      <div
        ref={scrollerRef}
        onScroll={(event) => setListScroll(scrollKey, event.currentTarget.scrollTop)}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {rows.length === 0 ? (
          !emptyText && feeds.length === 0 ? (
            <div className="mx-auto max-w-[560px] px-4 py-6">
              <p className="mb-4 text-center text-sm text-[var(--muted)]">
                {t("还没有订阅源，先挑几个推荐源开始阅读吧")}
              </p>
              <RecommendedFeedsPanel compact />
            </div>
          ) : (
            <p className="px-4 py-10 text-center text-[var(--muted)]">
              {emptyText ?? t("暂无文章，可在「订阅源」中逐个刷新")}
            </p>
          )
        ) : (
          rows.map((row) =>
            "article" in row ? (
              <ArticleRow
                key={row.key}
                article={row.article}
                active={selectedArticleId === row.article.id}
                onSelect={onSelect}
                snippet={snippets?.[row.article.id]}
              />
            ) : (
              <FeedCollapseRow
                key={row.key}
                feedTitle={row.feedTitle}
                members={row.articles}
                expanded={expandedFeeds.includes(row.feedId)}
                onToggle={() => toggleFeed(row.feedId)}
                onMarkRead={(mode) =>
                  void markFeedRead(
                    row.feedId,
                    row.articles.map((article) => article.id),
                    mode,
                  )
                }
                selectedArticleId={selectedArticleId}
                onSelect={onSelect}
              />
            ),
          )
        )}
      </div>
    </section>
  );
}
