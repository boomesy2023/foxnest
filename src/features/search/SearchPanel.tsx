import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import type { Article } from "../../types";
import { displayText } from "../../lib/textDisplay";
import { useAppStore } from "../../store/useAppStore";
import { searchArticles, type SearchHit } from "../articles/searchRepo";
import { t } from "../../i18n";

interface SearchPanelProps {
  onClose: () => void;
  /** Open a hit and keep the surrounding result list as the reading queue. */
  onSelectArticle: (article: Article, queue: Article[]) => void;
}

/**
 * Modal search panel: type a term, see local matches with highlighted snippets,
 * tap a hit to read it. Searching happens locally in SQLite via searchArticles.
 */
export function SearchPanel({ onClose, onSelectArticle }: SearchPanelProps) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const term = query.trim();
  const active = term.length >= 2;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Escape closes the panel; Cmd/Ctrl+F re-focuses the query field.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Debounced local search, mirroring the behaviour of the old header field.
  useEffect(() => {
    if (!active) {
      setHits(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void searchArticles(term)
        .then((result) => {
          if (cancelled) return;
          setHits(result);
          setSearching(false);
        })
        .catch((error) => {
          if (cancelled) return;
          setHits([]);
          setSearching(false);
          useAppStore
            .getState()
            .showToast(t("搜索失败：{v0}", { v0: error instanceof Error ? error.message : String(error) }));
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, term]);

  const results = useMemo(() => (hits ?? []).map((hit) => hit.article), [hits]);
  const snippets = useMemo(
    () => Object.fromEntries((hits ?? []).map((hit) => [hit.article.id, hit.snippet])),
    [hits],
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={t("搜索本地文章")}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[85dvh] w-full max-w-xl flex-col rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] md:rounded-xl">
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-4 py-3">
          <Search size={17} className="shrink-0 text-[var(--muted)]" />
          <div className="relative min-w-0 flex-1">
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("搜索本地文章…")}
              aria-label={t("搜索关键词")}
              className="w-full bg-transparent py-1 text-sm text-[var(--text)] outline-none placeholder:text-[var(--muted)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-0 top-1/2 -translate-y-1/2 p-1 text-[var(--muted)] hover:text-[var(--text)]"
                aria-label={t("清除搜索")}
              >
                <X size={15} />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--accent-soft)]"
            aria-label={t("关闭搜索")}
          >
            <X size={18} />
          </button>
        </div>

        {active && (
          <p className="shrink-0 border-b border-[var(--border)] px-4 py-2 text-[11px] text-[var(--muted)]">
            {searching ? t("搜索中…") : t("找到 {v0} 篇匹配「{v1}」的文章", { v0: results.length, v1: term })}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {!active ? (
            <p className="px-4 py-12 text-center text-xs text-[var(--muted)]">
              {t("输入至少 2 个字搜索本地文章")}
            </p>
          ) : searching && hits === null ? (
            <p className="px-4 py-12 text-center text-xs text-[var(--muted)]">{t("搜索中…")}</p>
          ) : results.length === 0 ? (
            <p className="px-4 py-12 text-center text-xs text-[var(--muted)]">
              {t("没有匹配的文章")}
            </p>
          ) : (
            <ul>
              {results.map((article) => (
                <li key={article.id}>
                  <button
                    type="button"
                    onClick={() => onSelectArticle(article, results)}
                    className="block w-full border-b border-[var(--border)] px-4 py-3 text-left hover:bg-[var(--accent-soft)]/50"
                  >
                    <p className="text-[13px] font-medium leading-snug text-[var(--text)]">
                      {displayText(article.title)}
                    </p>
                    <p className="mt-1 text-[10px] text-[var(--muted)]">
                      {displayText(article.feedTitle)}
                    </p>
                    {snippets[article.id] && (
                      <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--muted)]">
                        {snippets[article.id]}
                      </p>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
