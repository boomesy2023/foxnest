import { useState } from "react";
import { Check, Code2, Cpu, FlaskConical, Headphones, Newspaper, Palette, Rss } from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { Button } from "../../shared/ui/Button";
import { cn } from "../../lib/cn";
import { FEED_CATEGORIES, type FeedCategory, type RecommendedFeed } from "./recommendedFeeds";
import { t } from "../../i18n";

const CATEGORY_ICONS: Record<FeedCategory, typeof Cpu> = {
  科技: Cpu,
  开发: Code2,
  设计: Palette,
  科学: FlaskConical,
  新闻: Newspaper,
  播客: Headphones,
};

export function normalizeFeedUrl(url: string): string {
  try {
    return new URL(url).href.replace(/\/+$/, "");
  } catch {
    return url.trim().replace(/\/+$/, "");
  }
}

interface RecommendedFeedsPanelProps {
  /** Compact layout for the empty article list: scrollable area without outer card. */
  compact?: boolean;
}

export function RecommendedFeedsPanel({ compact = false }: RecommendedFeedsPanelProps) {
  const feeds = useAppStore((s) => s.feeds);
  const recommendedFeeds = useAppStore((s) => s.recommendedFeeds);
  const addFeed = useAppStore((s) => s.addFeed);
  const [activeCategory, setActiveCategory] = useState<FeedCategory>(FEED_CATEGORIES[0]);
  const [presetAdding, setPresetAdding] = useState<string | null>(null);
  const [error, setError] = useState("");

  const addPreset = async (preset: RecommendedFeed) => {
    const presetUrl = normalizeFeedUrl(preset.url);
    if (feeds.some((feed) => normalizeFeedUrl(feed.url) === presetUrl)) return;
    setPresetAdding(preset.url);
    setError("");
    try {
      await addFeed({ title: preset.title, url: preset.url, folder: preset.category, kind: "rss" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("订阅源添加失败"));
    } finally {
      setPresetAdding(null);
    }
  };

  const categoryFeeds = recommendedFeeds.filter((feed) => feed.category === activeCategory);

  return (
    <section
      className={cn(
        "min-w-0 overflow-hidden",
        compact ? "rounded-xl border border-[var(--border)] bg-[var(--surface)] text-left" : "rounded-xl border border-[var(--border)] bg-[var(--surface)]",
      )}
    >
      <div className="flex min-h-16 items-center border-b border-[var(--border)] px-4 py-3">
        <div>
          <h2 className="text-sm font-medium">{t("推荐订阅源")}</h2>
          <p className="mt-0.5 text-[11px] text-[var(--muted)]">{t("官方或长期维护的 RSS / Atom")}</p>
        </div>
      </div>
      {error && (
        <p className="border-b border-red-500/20 bg-red-500/5 px-4 py-2 text-xs text-red-600">{error}</p>
      )}
      <div
        className="flex gap-1 overflow-x-auto border-b border-[var(--border)] px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="tablist"
      >
        {FEED_CATEGORIES.map((category) => {
          const Icon = CATEGORY_ICONS[category];
          const count = recommendedFeeds.filter((feed) => feed.category === category).length;
          const active = category === activeCategory;
          return (
            <button
              key={category}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveCategory(category)}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs transition-colors",
                active
                  ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                  : "text-[var(--muted)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--text)]",
              )}
            >
              <Icon size={12} />
              {category}
              <span className={cn("text-[10px]", active ? "text-[var(--accent)]" : "text-[var(--muted)]")}>{count}</span>
            </button>
          );
        })}
      </div>
      <div className={cn("divide-y divide-[var(--border)]", compact && "max-h-[46vh] overflow-y-auto")} role="tabpanel">
        {categoryFeeds.length === 0 && (
          <p className="px-4 py-8 text-center text-xs text-[var(--muted)]">{t("该分类暂无推荐订阅源")}</p>
        )}
        {categoryFeeds.map((preset) => {
          const presetUrl = normalizeFeedUrl(preset.url);
          const added = feeds.some((feed) => normalizeFeedUrl(feed.url) === presetUrl);
          const host = preset.url.replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "");
          return (
            <div
              key={preset.url}
              className={cn(
                "grid min-h-[68px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--accent-soft)]/20",
                added && "bg-[var(--accent-soft)]/10",
              )}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                <Rss size={14} />
              </span>
              <div className="min-w-0">
                <div className="flex min-w-0 items-baseline gap-2">
                  <p className="min-w-0 truncate text-[13px] font-medium">{preset.title}</p>
                  <p className="hidden shrink-0 truncate text-[10px] text-[var(--muted)] sm:inline">{host}</p>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted)]">{preset.description}</p>
              </div>
              <Button
                size="sm"
                variant={added ? "ghost" : "primary"}
                className="h-8 w-[72px] px-0"
                disabled={added || presetAdding !== null}
                onClick={() => void addPreset(preset)}
              >
                {added ? <><Check size={12} />{t("已添加")}</> : presetAdding === preset.url ? t("添加中…") : t("添加")}
              </Button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
