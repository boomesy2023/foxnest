import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookMarked,
  Database,
  Download,
  FileJson,
  FileText,
  Headphones,
  NotebookPen,
  RefreshCw,
  Rss,
  Sparkles,
  Star,
  Tag,
  Trash2,
} from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { Button } from "../../shared/ui/Button";
import { cn } from "../../lib/cn";
import { loadDashboardStats, loadReviewArticles, type DashboardStats } from "./dashboardRepo";
import { buildReadingReview, type FeedRank, type YearSummary } from "./readingReview";
import { exportLibraryMarkdown } from "./libraryExport";
import { exportBackupJson, saveBackupFile, pickBackupFile, parseBackup, type BackupPayload } from "../settings/backup";
import { saveOpmlFile } from "../feeds/opmlFile";
import { exportNotes } from "../notes/noteExport";
import { countCleanableArticles } from "../articles/retentionRepo";
import { t } from "../../i18n";

const MONTH_LABELS = [t("1月"), t("2月"), t("3月"), t("4月"), t("5月"), t("6月"), t("7月"), t("8月"), t("9月"), t("10月"), t("11月"), t("12月")];

const RETENTION_OPTIONS = [
  { value: 0, label: t("关闭") },
  { value: 30, label: t("30 天") },
  { value: 90, label: t("90 天") },
  { value: 180, label: t("180 天") },
  { value: 365, label: t("365 天") },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(timestamp: number): string {
  if (!timestamp) return "—";
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function StatCard({
  icon,
  label,
  value,
  hint,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3.5">
      <div className="flex items-center gap-1.5 text-[var(--muted)]">
        {icon}
        <span className="text-[11px]">{label}</span>
      </div>
      <p className="mt-2 text-xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-[10px] text-[var(--muted)]">{hint}</p>}
    </div>
  );
}

function MonthChart({ months }: { months: number[] }) {
  const max = Math.max(1, ...months);
  return (
    <div className="flex h-28 items-end gap-1">
      {months.map((count, index) => (
        <div key={index} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1">
          <div
            className="w-full rounded-t bg-[var(--accent)] opacity-80"
            style={{ height: `${Math.max(count ? 6 : 2, (count / max) * 88)}px` }}
            title={t("{v0}：{v1} 篇", { v0: MONTH_LABELS[index], v1: count })}
          />
          <span className="text-[9px] text-[var(--muted)]">{index % 2 === 0 ? index + 1 : ""}</span>
        </div>
      ))}
    </div>
  );
}

function YearPanel({ year }: { year: YearSummary }) {
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-lg font-semibold">{year.year}</span>
        <span className="text-xs text-[var(--muted)]">
          {t("收录")} {year.total} {t("篇 · 已读")} {year.read} {t("篇（")}{Math.round(year.readRatio * 100)}%）
        </span>
      </div>
      <MonthChart months={year.months} />
      <p className="mt-1 text-center text-[10px] text-[var(--muted)]">{t("按文章发布月份统计")}</p>
    </div>
  );
}

function FeedRanking({ feeds }: { feeds: FeedRank[] }) {
  if (feeds.length === 0) {
    return <p className="text-xs text-[var(--muted)]">{t("还没有可统计的文章。")}</p>;
  }
  const max = Math.max(1, ...feeds.map((feed) => feed.count));
  return (
    <ul className="space-y-2">
      {feeds.map((feed) => (
        <li key={feed.feedId}>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate">{feed.title}</span>
            <span className="shrink-0 tabular-nums text-[var(--muted)]">{feed.count} {t("篇")}</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--border)]">
            <div
              className="h-full rounded-full bg-[var(--accent)] opacity-70"
              style={{ width: `${(feed.count / max) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function DataDashboard() {
  const showToast = useAppStore((s) => s.showToast);
  const importBackup = useAppStore((s) => s.importBackup);
  const exportFeedsToOpml = useAppStore((s) => s.exportFeedsToOpml);
  const notes = useAppStore((s) => s.notes);
  const retentionDays = useAppStore((s) => s.settings.retentionDays);
  const setRetentionDays = useAppStore((s) => s.setRetentionDays);
  const cleanupArticlesNow = useAppStore((s) => s.cleanupArticlesNow);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [reviewArticles, setReviewArticles] = useState<Awaited<ReturnType<typeof loadReviewArticles>>>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [cleanable, setCleanable] = useState<number | null>(null);
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [backupPreview, setBackupPreview] = useState<{
    name: string;
    text: string;
    payload: BackupPayload;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      const [nextStats, articles, cleanableCount] = await Promise.all([
        loadDashboardStats(),
        loadReviewArticles(),
        countCleanableArticles(retentionDays),
      ]);
      setStats(nextStats);
      setReviewArticles(articles);
      setCleanable(cleanableCount);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [retentionDays]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setConfirmCleanup(false);
  }, [retentionDays]);

  const changeRetention = (days: number) => {
    void setRetentionDays(days).then(() => load());
  };

  const runCleanup = async () => {
    setCleaning(true);
    try {
      await cleanupArticlesNow();
    } finally {
      setCleaning(false);
      setConfirmCleanup(false);
      await load();
    }
  };

  const review = useMemo(() => buildReadingReview(reviewArticles), [reviewArticles]);
  useEffect(() => {
    if (selectedYear === null && review.years.length) {
      setSelectedYear(review.years[review.years.length - 1].year);
    }
  }, [review.years, selectedYear]);

  const yearPanel = useMemo(
    () => review.years.find((y) => y.year === selectedYear) ?? review.peakYear,
    [review.years, review.peakYear, selectedYear],
  );

  const runExport = async (
    label: string,
    action: () => Promise<boolean | void>,
  ) => {
    setBusy(true);
    try {
      const saved = await action();
      if (saved !== false) showToast(t("{v0}已导出", { v0: label }));
    } catch (err) {
      showToast(t("{v0}导出失败：{v1}", { v0: label, v1: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    const file = await pickBackupFile();
    if (!file) return;
    try {
      const payload = parseBackup(file.text);
      setBackupPreview({ name: file.name, text: file.text, payload });
    } catch (err) {
      showToast(t("备份文件无效：{v0}", { v0: err instanceof Error ? err.message : String(err) }));
    }
  };

  const confirmImport = async () => {
    if (!backupPreview) return;
    setBusy(true);
    try {
      await importBackup(backupPreview.text);
      setBackupPreview(null);
      await load();
    } catch (err) {
      showToast(t("导入失败：{v0}", { v0: err instanceof Error ? err.message : String(err) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1600px] px-4 py-5 md:px-8 md:py-7">
        <div className="mb-5 flex items-start gap-3">
          <span className="rounded-lg bg-[var(--accent-soft)] p-2 text-[var(--accent)]">
            <Database size={20} />
          </span>
          <div>
            <h1 className="text-lg font-semibold">{t("数据主控台")}</h1>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              {t("你的所有内容都保存在这台设备上。在这里查看数据资产、回顾阅读轨迹，并把它们完整带走。")}
            </p>
          </div>
        </div>

        {error && (
          <p className="mb-4 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/30">
            {t("读取数据失败：")}{error}
          </p>
        )}

        <section className="mb-7">
          <h2 className="mb-3 text-sm font-medium">{t("我的数据资产")}</h2>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            <StatCard icon={<Rss size={13} />} label={t("订阅源")} value={stats?.feedCount ?? "—"} />
            <StatCard icon={<BookMarked size={13} />} label={t("文章")} value={stats?.articleCount ?? "—"} hint={stats ? t("未读 {v0}", { v0: stats.unreadCount }) : undefined} />
            <StatCard icon={<Star size={13} />} label={t("收藏")} value={stats?.starredCount ?? "—"} />
            <StatCard icon={<NotebookPen size={13} />} label={t("笔记")} value={stats?.noteCount ?? "—"} />
            <StatCard icon={<Tag size={13} />} label={t("剪藏")} value={stats?.clippingCount ?? "—"} />
            <StatCard icon={<Headphones size={13} />} label={t("播客剧集")} value={stats?.podcastCount ?? "—"} />
            <StatCard icon={<FileText size={13} />} label={t("含全文")} value={stats?.fullTextCount ?? "—"} />
            <StatCard icon={<Database size={13} />} label={t("正文体积")} value={stats ? formatBytes(stats.contentBytes) : "—"} />
            <StatCard icon={<Sparkles size={13} />} label={t("累计已读")} value={stats?.articleCount ? (stats.articleCount - stats.unreadCount) : "—"} />
            <StatCard icon={<Download size={13} />} label={t("最早收录")} value={stats ? formatDate(stats.oldestPublishedAt) : "—"} />
          </div>
        </section>

        <section className="mb-7 grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="text-sm font-medium">{t("年度阅读回顾")}</h2>
              {review.years.length > 1 && (
                <select
                  value={selectedYear ?? ""}
                  onChange={(event) => setSelectedYear(Number(event.target.value))}
                  className="rounded-md border border-[var(--border)] bg-transparent px-2 py-1 text-xs"
                  aria-label={t("选择年份")}
                >
                  {review.years.map((y) => (
                    <option key={y.year} value={y.year}>{y.year} {t("年")}</option>
                  ))}
                </select>
              )}
            </div>
            {yearPanel ? (
              <>
                <YearPanel year={yearPanel} />
                {review.peakYear && (
                  <p className="mt-3 border-t border-[var(--border)] pt-3 text-xs text-[var(--muted)]">
                    {t("最高产的一年是")} <span className="font-medium text-[var(--text)]">{review.peakYear.year}</span>{t("，收录了")} {review.peakYear.total} {t("篇文章；历史累计已读")} {review.totalRead} {t("篇，分布在")} {review.activeDays} {t("个日子里。")}
                  </p>
                )}
              </>
            ) : (
              <p className="py-10 text-center text-xs text-[var(--muted)]">{t("还没有文章数据，先添加几个订阅源吧。")}</p>
            )}
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <h2 className="mb-4 text-sm font-medium">{t("最活跃的订阅源")}</h2>
            <FeedRanking feeds={review.topFeeds} />
          </div>
        </section>

        <section className="mb-7">
          <h2 className="mb-1 text-sm font-medium">{t("导出与备份")}</h2>
          <p className="mb-3 text-xs text-[var(--muted)]">
            {t("全部在本地完成，不上传任何内容。媒体文件（图片、视频、音频）不在文本导出范围内。")}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="mb-1 flex items-center gap-2">
                <FileJson size={16} className="text-[var(--accent)]" />
                <h3 className="text-[13px] font-medium">{t("完整备份（JSON）")}</h3>
              </div>
              <p className="mb-3 text-xs text-[var(--muted)]">
                {t("包含订阅源、文章正文、笔记、剪藏和设置。可用于完整恢复；凭据和媒体文件除外。")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={() => void runExport(t("备份"), async () => { await saveBackupFile(await exportBackupJson()); })}>
                  <Download size={14} /> {t("导出备份")}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void handleImport()}>
                  {t("导入备份")}
                </Button>
              </div>
              {backupPreview && (
                <div className="mt-3 rounded-md border border-[var(--accent)]/40 bg-[var(--accent-soft)]/40 p-3" role="alert">
                  <p className="text-xs font-medium">{t("确认导入「")}{backupPreview.name}」？</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted)]">
                    {t("将导入")} {backupPreview.payload.feeds.length} {t("个订阅源、")}
                    {backupPreview.payload.articles.length} {t("篇文章、")}
                    {backupPreview.payload.notes.length} {t("条笔记、")}
                    {backupPreview.payload.clippings.length} {t("条剪藏；同 ID 记录会被覆盖，其他现有数据保留。")}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" disabled={busy} onClick={() => void confirmImport()}>
                      {t("确认导入")}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => setBackupPreview(null)}>
                      {t("取消")}
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="mb-1 flex items-center gap-2">
                <BookMarked size={16} className="text-[var(--accent)]" />
                <h3 className="text-[13px] font-medium">{t("阅读归档（Markdown）")}</h3>
              </div>
              <p className="mb-3 text-xs text-[var(--muted)]">
                {t("人可读的纯文本归档：文章正文、笔记、剪藏分节整理，可用任何编辑器打开或导入其他工具。")}
              </p>
              <Button size="sm" disabled={busy} onClick={() => void runExport(t("归档"), () => exportLibraryMarkdown())}>
                <Download size={14} /> {t("导出归档")}
              </Button>
            </div>

            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="mb-1 flex items-center gap-2">
                <Rss size={16} className="text-[var(--accent)]" />
                <h3 className="text-[13px] font-medium">{t("订阅源列表（OPML）")}</h3>
              </div>
              <p className="mb-3 text-xs text-[var(--muted)]">
                {t("标准 OPML 格式，可一键导入其他阅读器，换工具不丢订阅关系。")}
              </p>
              <Button size="sm" disabled={busy} onClick={() => void runExport(t("订阅源"), async () => {
                const xml = await exportFeedsToOpml();
                return saveOpmlFile("foxnest-subscriptions.opml", xml);
              })}>
                <Download size={14} /> {t("导出 OPML")}
              </Button>
            </div>

            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="mb-1 flex items-center gap-2">
                <NotebookPen size={16} className="text-[var(--accent)]" />
                <h3 className="text-[13px] font-medium">{t("笔记（Markdown）")}</h3>
              </div>
              <p className="mb-3 text-xs text-[var(--muted)]">
                {t("只导出划选笔记，按文章整理，方便单独留存或分享。")}
              </p>
              <Button size="sm" disabled={busy || notes.length === 0} onClick={() => void runExport(t("笔记"), () => exportNotes(notes))}>
                <Download size={14} /> {t("导出笔记")}
              </Button>
            </div>
          </div>
        </section>

        <section className="mb-7">
          <h2 className="mb-1 text-sm font-medium">{t("存储与清理")}</h2>
          <p className="mb-3 text-xs leading-relaxed text-[var(--muted)]">
            {t("自动清理只删除「已读、未收藏、无笔记」的文章，且达到下方保留期，清理后无法恢复，建议先导出备份。")}
          </p>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-[var(--muted)]">{t("自动清理保留期（启动时执行一次）")}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {RETENTION_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  onClick={() => changeRetention(option.value)}
                  className={cn(
                    "rounded-md border px-3 py-1.5 text-xs",
                    retentionDays === option.value
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "border-[var(--border)] hover:border-[var(--accent)]/50",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
              <p className="text-xs leading-relaxed text-[var(--muted)]">
                {retentionDays > 0
                  ? t("当前策略可清理 {v0} 篇超过 {v1} 天的文章", { v0: cleanable ?? "…", v1: retentionDays })
                  : t("不限时间，可清理 {v0} 篇符合条件的文章", { v0: cleanable ?? "…" })}
              </p>
              {confirmCleanup ? (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={cleaning || busy}
                    onClick={() => void runCleanup()}
                  >
                    <Trash2 size={13} />
                    {cleaning ? t("清理中…") : t("确认清理 {v0} 篇", { v0: cleanable ?? 0 })}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={cleaning} onClick={() => setConfirmCleanup(false)}>
                    {t("取消")}
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  disabled={!cleanable || busy}
                  onClick={() => setConfirmCleanup(true)}
                >
                  <RefreshCw size={13} />
                  {t("立即清理")}
                </Button>
              )}
            </div>
          </div>
        </section>

        <p className={cn("pb-6 text-center text-[11px] text-[var(--muted)]")}>
          {t("数据主控台完全在你的设备上运行 · Foxnest 本地优先阅读器")}
        </p>
      </div>
    </div>
  );
}
