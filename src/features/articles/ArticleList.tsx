import { useMemo } from "react";
import { Check, Headphones, Pause, Play, Star } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { cn } from "../../lib/cn";
import { displayText } from "../../lib/zhConvert";
import type { Article } from "../../types";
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

interface ArticleListProps {
  articles: Article[];
  emptyText?: string;
}

export function ArticleList({ articles, emptyText }: ArticleListProps) {
  const selectedArticleId = useAppStore((s) => s.selectedArticleId);
  const selectArticle = useAppStore((s) => s.selectArticle);
  const toggleRead = useAppStore((s) => s.toggleRead);
  const toggleStarred = useAppStore((s) => s.toggleStarred);
  const convert = useAppStore((s) => s.settings.convertTraditional);
  const playingId = usePlayerStore((s) => s.episode?.id);
  const paused = usePlayerStore((s) => s.audio.paused);

  const sorted = useMemo(
    () => [...articles].sort((a, b) => b.publishedAt - a.publishedAt),
    [articles],
  );

  return (
    <section className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {sorted.length === 0 ? (
          <p className="px-4 py-10 text-center text-[var(--muted)]">
            {emptyText ?? "暂无文章，可在「订阅源」中逐个刷新"}
          </p>
        ) : (
          sorted.map((article) => {
            const active = selectedArticleId === article.id;
            return (
              <div
                key={article.id}
                onClick={() => selectArticle(article.id)}
                className={cn(
                  "group relative cursor-pointer border-b border-[var(--border)] py-4 pl-4 pr-3 transition-colors",
                  active ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--accent-soft)]/50",
                )}
              >
                {/* Unread marker: a bright left rail, the strongest at-a-glance signal. */}
                {!article.isRead && (
                  <span className="absolute bottom-0 left-0 top-0 w-[3px] bg-[var(--accent)]" />
                )}
                <div className="min-w-0">
                  <h3 className={cn(
                    "line-clamp-2 text-[17px] leading-relaxed md:text-[18px]",
                    article.isRead
                      ? "font-normal text-[var(--muted)]"
                      : "font-semibold text-[var(--text)]",
                  )}>
                    {article.isRead === 1 && <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[var(--muted)] align-middle opacity-50" />}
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
            );
          })
        )}
      </div>
    </section>
  );
}
