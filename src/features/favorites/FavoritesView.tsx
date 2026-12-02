import { Bookmark, Star } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { cn } from "../../lib/cn";
import { ArticleList } from "../articles/ArticleList";
import { ClippingsView } from "../clippings/ClippingsView";

/** A single home for starred articles and external clippings. */
export function FavoritesView() {
  const tab = useAppStore((s) => s.favoriteTab);
  const setTab = useAppStore((s) => s.setFavoriteTab);
  const articles = useAppStore((s) => s.articles);
  const setPage = useAppStore((s) => s.setPage);
  const selectArticle = useAppStore((s) => s.selectArticle);

  const starred = articles.filter((article) => article.isStarred === 1);

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--border)] px-4 pt-[env(safe-area-inset-top)] md:px-8">
        <TabButton active={tab === "articles"} onClick={() => setTab("articles")} icon={<Star size={14} />} label="文章收藏" count={starred.length} />
        <TabButton active={tab === "clippings"} onClick={() => setTab("clippings")} icon={<Bookmark size={14} />} label="剪藏" />
      </div>
      <div className="min-h-0 flex-1">
        {tab === "articles" ? (
          <ArticleList
            articles={starred}
            emptyText="还没有收藏的文章，在阅读列表点星标即可收藏"
            onSelect={(id) => {
              selectArticle(id);
              setPage("reader");
            }}
          />
        ) : (
          <ClippingsView embedded />
        )}
      </div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  count?: number;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 border-b-2 px-3 py-3 text-[13px] font-medium transition-colors",
        active
          ? "border-[var(--accent)] text-[var(--accent)]"
          : "border-transparent text-[var(--muted)] hover:text-[var(--text)]",
      )}
    >
      {icon}
      {label}
      {count !== undefined && count > 0 && (
        <span className="rounded-full bg-[var(--border)] px-1.5 text-[10px] tabular-nums text-[var(--muted)]">{count}</span>
      )}
    </button>
  );
}
