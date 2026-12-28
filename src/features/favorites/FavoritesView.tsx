import { useMemo, useState } from "react";
import { BookOpen, Check, ExternalLink, FileText, Pencil, Plus, Rss, Search, Star, Trash2, X } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { cn } from "../../lib/cn";
import { displayText } from "../../lib/textDisplay";
import { openExternalUrl } from "../../lib/db";
import { safeJsonArray } from "../../lib/utils";
import type { Article, Clipping, ClippingKind } from "../../types";
import { Button } from "../../shared/ui/Button";
import { ClippingEditor, draftFromClipping } from "../clippings/ClippingEditor";
import { emptyClippingDraft, type ClippingDraft } from "../clippings/shareCapture";import { t } from "../../i18n";

import {
  ClippingPreview,
  PreviewThumb,
  domainFromUrl,
  normalizeTag,
} from "../clippings/clippingUi";

type Filter = "all" | "article" | ClippingKind;

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "all", label: t("全部") },
  { value: "article", label: t("文章") },
  { value: "link", label: t("链接") },
  { value: "image", label: t("图片") },
  { value: "video", label: t("视频") },
  { value: "note", label: t("文本") },
  { value: "pdf", label: "PDF" },
  { value: "html", label: t("正文") },
];

type FavoriteItem =
  | { type: "article"; id: string; time: number; article: Article }
  | { type: "clipping"; id: string; time: number; clipping: Clipping };

function timeLabel(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const hour = 60 * 60 * 1000;
  if (diff < hour) return t("{v0} 分钟前", { v0: Math.max(1, Math.floor(diff / 60000)) });
  if (diff < 24 * hour) return t("{v0} 小时前", { v0: Math.floor(diff / hour) });
  if (diff < 7 * 24 * hour) return t("{v0} 天前", { v0: Math.floor(diff / (24 * hour)) });
  return new Date(timestamp).toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

/** A single home for starred articles and clippings, merged into one timeline. */
export function FavoritesView() {
  const articles = useAppStore((s) => s.articles);
  const clippings = useAppStore((s) => s.clippings);
  const setPage = useAppStore((s) => s.setPage);
  const selectArticle = useAppStore((s) => s.selectArticle);
  const deleteClipping = useAppStore((s) => s.deleteClipping);
  const openNote = useAppStore((s) => s.openNote);

  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<Clipping | null>(null);
  const [draft, setDraft] = useState<ClippingDraft | null>(null);

  const items = useMemo<FavoriteItem[]>(() => {
    const result: FavoriteItem[] = [];
    for (const article of articles) {
      if (article.isStarred !== 1) continue;
      result.push({ type: "article", id: `a:${article.id}`, time: article.publishedAt, article });
    }
    for (const clipping of clippings) {
      result.push({ type: "clipping", id: `c:${clipping.id}`, time: clipping.createdAt, clipping });
    }
    return result.sort((a, b) => b.time - a.time);
  }, [articles, clippings]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter !== "all") {
        if (filter === "article") {
          if (item.type !== "article") return false;
        } else if (item.type !== "clipping" || item.clipping.kind !== filter) {
          return false;
        }
      }
      if (!needle) return true;
      if (item.type === "article") {
        const article = item.article;
        return `${article.title} ${article.summary} ${article.feedTitle}`.toLowerCase().includes(needle);
      }
      const clipping = item.clipping;
      const tags = safeJsonArray(clipping.tags).join(" ");
      return `${clipping.title} ${clipping.summary} ${clipping.url} ${tags}`.toLowerCase().includes(needle);
    });
  }, [items, filter, query]);

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 border-b border-[var(--border)] px-4 pb-3 pt-5 md:px-8 md:pt-7">
        <div className="mx-auto max-w-[1600px] space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("搜索收藏的文章与剪藏…")}
                aria-label={t("搜索收藏")}
                className="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] py-1.5 pl-8 pr-7 text-xs outline-none focus:border-[var(--accent)]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
                  aria-label={t("清除搜索")}
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <Button variant="primary" size="sm" onClick={() => setDraft(emptyClippingDraft())}>
              <Plus size={14} /> {t("添加")}
            </Button>
          </div>
          <div className="flex flex-wrap gap-1">
            {FILTERS.map((item) => (
              <button
                key={item.value}
                onClick={() => setFilter(item.value)}
                className={cn(
                  "rounded-md px-2.5 py-1.5 text-xs",
                  filter === item.value
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--muted)] hover:bg-[var(--accent-soft)]/60",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 md:px-8">
        {visible.length === 0 ? (
          <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-center">
            <p className="text-sm font-medium">{t("还没有收藏内容")}</p>
            <p className="text-xs text-[var(--muted)]">{t("在阅读列表点星标收藏文章，或用右上角按钮添加文本、链接、图片等剪藏")}</p>
          </div>
        ) : (
          <div className="mx-auto max-w-[1600px] divide-y divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
            {visible.map((item) =>
              item.type === "article" ? (
                <FavoriteArticleRow
                  key={item.id}
                  article={item.article}
                  onOpen={() => {
                    selectArticle(item.article.id);
                    setPage("reader");
                  }}
                />
              ) : (
                <FavoriteClippingRow
                  key={item.id}
                  clipping={item.clipping}
                  onPreview={() => setPreview(item.clipping)}
                  onEdit={() => setDraft(draftFromClipping(item.clipping))}
                  onOpenOriginal={() => void openNote(item.clipping.id)}
                  onDelete={() => void deleteClipping(item.clipping.id)}
                />
              ),
            )}
          </div>
        )}
      </div>

      <ClippingPreview
        item={preview}
        onClose={() => setPreview(null)}
        onDelete={() => {
          if (preview) void deleteClipping(preview.id);
          setPreview(null);
        }}
      />
      <ClippingEditor draft={draft} onClose={() => setDraft(null)} />
    </div>
  );
}

function FavoriteArticleRow({
  article,
  onOpen,
}: {
  article: Article;
  onOpen: () => void;
}) {
  const toggleRead = useAppStore((s) => s.toggleRead);
  const toggleStarred = useAppStore((s) => s.toggleStarred);
  const excerpt = article.summary.replace(/\s+/g, " ").trim();

  return (
    <div className="flex items-center gap-3 px-3 py-2.5 hover:bg-[var(--accent-soft)]/40">
      <button onClick={onOpen} className="flex h-14 w-20 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--accent-soft)]/50 text-[var(--accent)]" title={t("打开文章")}>
        {article.audioUrl ? <Rss size={18} /> : <FileText size={18} />}
        <span className="rounded bg-[var(--accent-soft)] px-1 text-[9px] text-[var(--accent)]">{t("文章")}</span>
      </button>
      <button onClick={onOpen} className="min-w-0 flex-1 text-left">
        <p className={cn("truncate text-[13px] font-medium", article.isRead ? "text-[var(--muted)]" : "")}>
          {displayText(article.title)}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">
          {displayText(article.feedTitle)} · {timeLabel(article.publishedAt)}
          {excerpt ? ` · ${displayText(excerpt)}` : ""}
        </p>
      </button>
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          onClick={() => void toggleRead(article.id)}
          className="rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--border)]"
          title={article.isRead ? t("标为未读") : t("标为已读")}
        >
          <Check size={14} className={article.isRead ? "text-[var(--accent)]" : ""} />
        </button>
        <button
          onClick={() => void toggleStarred(article.id)}
          className="rounded-md p-1.5 text-[var(--muted)] hover:bg-amber-50 hover:text-amber-600"
          title={t("取消收藏")}
        >
          <Star size={14} className="fill-amber-400 text-amber-500" />
        </button>
      </div>
    </div>
  );
}

function FavoriteClippingRow({
  clipping,
  onPreview,
  onEdit,
  onOpenOriginal,
  onDelete,
}: {
  clipping: Clipping;
  onPreview: () => void;
  onEdit: () => void;
  onOpenOriginal: () => void;
  onDelete: () => void;
}) {
  const tags = safeJsonArray(clipping.tags).map(normalizeTag);
  const domain = clipping.url ? domainFromUrl(clipping.url) : "";
  const excerpt = clipping.summary.replace(/\s+/g, " ").trim();

  return (
    <div className="flex items-center gap-3 px-3 py-2.5 hover:bg-[var(--accent-soft)]/40">
      <PreviewThumb item={clipping} onOpen={onPreview} />
      <button onClick={onPreview} className="min-w-0 flex-1 text-left">
        <p className="truncate text-[13px] font-medium">{clipping.title}</p>
        <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">
          {timeLabel(clipping.createdAt)} · {clipping.source}
          {domain ? ` · ${domain}` : ""}
          {excerpt ? ` · ${excerpt}` : ""}
        </p>
        {tags.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {tags.map((tag) => (
              <span key={tag} className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--accent)]">{tag}</span>
            ))}
          </div>
        )}
      </button>
      <div className="flex shrink-0 items-center gap-0.5">
        {clipping.articleId && (
          <button onClick={onOpenOriginal} className="rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--border)]" title={t("打开原文")} aria-label={t("打开原文")}>
            <BookOpen size={14} />
          </button>
        )}
        {clipping.url && (
          <button onClick={() => void openExternalUrl(clipping.url)} className="rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--border)]" title={t("查看原始链接")}>
            <ExternalLink size={14} />
          </button>
        )}
        <button onClick={onEdit} className="rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--border)]" title={t("编辑")} aria-label={t("编辑剪藏")}>
          <Pencil size={14} />
        </button>
        <button onClick={onDelete} className="rounded-md p-1.5 text-[var(--muted)] hover:bg-red-50 hover:text-red-600" title={t("删除剪藏")} aria-label={t("删除剪藏")}>
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}
