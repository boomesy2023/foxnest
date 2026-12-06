import { useMemo, useRef, useState, type PointerEvent } from "react";
import { Check, ChevronDown, ChevronRight, Headphones, Layers, Pause, Play, Star } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { cn } from "../../lib/cn";
import { displayText } from "../../lib/zhConvert";
import type { Article, TopicWithArticles } from "../../types";
import { formatClock } from "../podcast/format";
import { usePlayerStore } from "../podcast/playerStore";
import { episodeFromArticle } from "../podcast/types";

function timeLabel(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const hour = 60 * 60 * 1000;
  if (diff < hour) return `${Math.max(1, Math.floor(diff / 60000))} 分钟前`;
  if (diff < 24 * hour) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 7 * 24 * hour) return `${Math.floor(diff / (24 * hour))} 天前`;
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
  /** 在时间流中把同一话题的多篇文章折叠成一条聚合条。 */
  groupDuplicates?: boolean;
}

function ArticleRow({ article, active, onSelect, nested }: { article: Article; active: boolean; onSelect?: (id: string) => void; nested?: boolean }) {
  const selectArticle = useAppStore((s) => s.selectArticle);
  const toggleRead = useAppStore((s) => s.toggleRead);
  const toggleStarred = useAppStore((s) => s.toggleStarred);
  const convert = useAppStore((s) => s.settings.convertTraditional);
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
        {article.isRead ? "标为未读" : "标为已读"}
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
            {displayText(article.title, convert)}
          </h3>
          {article.summary && (
            <p className="mt-2 line-clamp-2 text-[13px] leading-relaxed text-[var(--muted)] md:text-[14px]">
              {displayText(article.summary.replace(/\s+/g, " ").trim(), convert)}
            </p>
          )}
          <div className="mt-3 flex items-center justify-between gap-3">
            <div className={cn(
              "flex min-w-0 items-center gap-2 text-xs md:text-[13px]",
              article.isRead ? "text-[var(--muted)] opacity-70" : "text-[var(--muted)]",
            )}>
              <span className="truncate">{displayText(article.feedTitle, convert)}</span>
              <span>·</span>
              <span className="shrink-0">{timeLabel(article.publishedAt)}</span>
              {article.audioUrl && (
                <>
                  <span>·</span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[var(--accent)]">
                    <Headphones size={12} />
                    {article.audioDurationSecs > 0 ? formatClock(article.audioDurationSecs) : "播客"}
                  </span>
                </>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {article.audioUrl && (
                <button
                  title={playingId === article.id ? (paused ? "继续播放" : "暂停") : "播放这一期"}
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
                title={article.isRead ? "标为未读" : "标为已读"}
                onClick={(event) => {
                  event.stopPropagation();
                  void toggleRead(article.id);
                }}
                className="flex h-8 w-8 items-center justify-center rounded hover:bg-[var(--border)]"
              >
                <Check size={15} className={article.isRead ? "text-[var(--accent)]" : ""} />
              </button>
              <button
                title={article.isStarred ? "取消收藏" : "收藏"}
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
        </div>
      </div>
    </div>
  );
}

/** 轻量聚合条：同一话题在当前筛选下有 ≥2 篇时折叠为一条。 */
function TopicClusterRow({
  topic,
  members,
  expanded,
  onToggle,
  selectedArticleId,
  onSelect,
}: {
  topic: TopicWithArticles;
  members: Article[];
  expanded: boolean;
  onToggle: () => void;
  selectedArticleId: string | null;
  onSelect?: (id: string) => void;
}) {
  const convert = useAppStore((s) => s.settings.convertTraditional);
  const sources = useMemo(
    () => Array.from(new Set(members.map((a) => a.feedTitle))),
    [members],
  );
  const latest = Math.max(...members.map((a) => a.publishedAt));
  const unread = members.filter((a) => !a.isRead).length;

  return (
    <div className="border-b border-[var(--border)]">
      <button
        className={cn(
          "flex w-full items-start gap-3 px-4 py-4 text-left",
          expanded ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--accent-soft)]/50",
        )}
        onClick={onToggle}
      >
        <span className="mt-1 shrink-0 text-[var(--accent)]">
          {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <Layers size={15} className="mt-1 shrink-0 text-[var(--accent)]" />
            <h3 className="line-clamp-2 text-[16px] font-semibold leading-relaxed text-[var(--text)] md:text-[17px]">
              {displayText(topic.label, convert)}
            </h3>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted)] md:text-[13px]">
            <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--accent)]">
              {members.length} 篇报道
            </span>
            {unread > 0 && (
              <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--accent)]">
                {unread} 未读
              </span>
            )}
            <span className="truncate">{displayText(sources.slice(0, 3).join("、"), convert)}</span>
            <span>·</span>
            <span className="shrink-0">{timeLabel(latest)}</span>
          </div>
        </div>
      </button>
      {expanded && (
        <div className="ml-4 border-l-2 border-[var(--accent)]/50 bg-[var(--accent-soft)]/25">
          {members.map((article) => (
            <ArticleRow
              key={article.id}
              article={article}
              active={selectedArticleId === article.id}
              onSelect={onSelect}
              nested
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function ArticleList({ articles, emptyText, onSelect, groupDuplicates }: ArticleListProps) {
  const selectedArticleId = useAppStore((s) => s.selectedArticleId);
  const topics = useAppStore((s) => s.topics);
  const [expandedClusters, setExpandedClusters] = useState<string[]>([]);

  const sorted = useMemo(
    () => [...articles].sort((a, b) => b.publishedAt - a.publishedAt),
    [articles],
  );

  // 先按当前筛选取文章，再看每个话题剩下几篇：≥2 才折叠，1 篇仍按单条显示。
  const groups = useMemo(() => {
    if (!groupDuplicates) return new Map<string, { topic: TopicWithArticles; members: Article[] }>();
    const visibleIds = new Set(articles.map((a) => a.id));
    const result = new Map<string, { topic: TopicWithArticles; members: Article[] }>();
    for (const topic of topics) {
      const members = topic.articles
        .filter((a) => visibleIds.has(a.id))
        .sort((a, b) => b.publishedAt - a.publishedAt);
      if (members.length < 2) continue;
      for (const member of members) result.set(member.id, { topic, members });
    }
    return result;
  }, [groupDuplicates, articles, topics]);

  type ListRow =
    | { key: string; article: Article }
    | { key: string; topic: TopicWithArticles; members: Article[] };

  const rows = useMemo<ListRow[]>(() => {
    const seen = new Set<string>();
    const result: ListRow[] = [];
    for (const article of sorted) {
      const group = groups.get(article.id);
      if (!group) {
        result.push({ key: article.id, article });
      } else if (!seen.has(group.topic.id)) {
        seen.add(group.topic.id);
        result.push({ key: `topic:${group.topic.id}`, topic: group.topic, members: group.members });
      }
    }
    return result;
  }, [sorted, groups]);

  return (
    <section className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-[var(--muted)]">
            {emptyText ?? "暂无文章，可在「订阅源」中逐个刷新"}
          </p>
        ) : (
          rows.map((row) =>
            "article" in row ? (
              <ArticleRow
                key={row.key}
                article={row.article}
                active={selectedArticleId === row.article.id}
                onSelect={onSelect}
              />
            ) : (
              <TopicClusterRow
                key={row.key}
                topic={row.topic}
                members={row.members}
                expanded={expandedClusters.includes(row.topic.id)}
                onToggle={() =>
                  setExpandedClusters((ids) =>
                    ids.includes(row.topic.id)
                      ? ids.filter((id) => id !== row.topic.id)
                      : [...ids, row.topic.id],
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
