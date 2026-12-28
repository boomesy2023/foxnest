import { Copy, Sparkles, X } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { zhCN } from "date-fns/locale";
import { cn } from "../../lib/cn";
import { copyText } from "../../lib/share";
import {
  SUMMARY_STYLE_LABELS,
  SUMMARY_STYLES,
  type SummaryStyle,
} from "../../features/translation/summaryService";
import { Button } from "./Button";
import { t } from "../../i18n";

interface SummaryCardProps {
  summary: string;
  style: SummaryStyle;
  summaryStyle: string;
  model: string;
  generatedAt: number;
  loading: boolean;
  progress: string;
  error: string;
  onStyleChange: (style: SummaryStyle) => void;
  onGenerate: () => void;
  onClose: () => void;
  onToast: (message: string) => void;
}

function engineLabel(modelLabel: string): string {
  if (!modelLabel) return "";
  const [engine, ...rest] = modelLabel.split(":");
  const model = rest.join(":");
  if (engine === "ollama") return model ? `Ollama · ${model}` : "Ollama";
  if (engine === "openai") return model ? t("OpenAI 兼容 · {v0}", { v0: model }) : t("OpenAI 兼容");
  return modelLabel;
}

export function SummaryCard({
  summary,
  style,
  summaryStyle,
  model,
  generatedAt,
  loading,
  progress,
  error,
  onStyleChange,
  onGenerate,
  onClose,
  onToast,
}: SummaryCardProps) {
  const hasSummary = Boolean(summary);
  const copy = async () => {
    if (!hasSummary) return;
    onToast((await copyText(summary)) ? t("摘要已复制") : t("复制失败，请重试"));
  };

  return (
    <section className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles size={15} className="shrink-0 text-[var(--accent)]" />
          <h2 className="text-[13px] font-medium">{t("AI 摘要")}</h2>
          {hasSummary && !loading && (
            <span className="truncate text-[11px] text-[var(--muted)]">
              {t(SUMMARY_STYLE_LABELS[summaryStyle as SummaryStyle] ?? "摘要")}
              {model ? ` · ${engineLabel(model)}` : ""}
              {generatedAt
                ? ` · ${formatDistanceToNow(generatedAt, { addSuffix: true, locale: zhCN })}`
                : ""}
            </span>
          )}
        </div>
        <button
          type="button"
          className="rounded p-1 text-[var(--muted)] hover:bg-[var(--accent-soft)]"
          onClick={onClose}
          aria-label={t("收起摘要")}
        >
          <X size={15} />
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {SUMMARY_STYLES.map((option) => (
          <button
            key={option}
            type="button"
            className={cn(
              "rounded-md border px-2.5 py-1 text-[11px] transition-colors",
              option === style
                ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                : "border-[var(--border)] text-[var(--muted)] hover:bg-[var(--accent-soft)]",
            )}
            onClick={() => onStyleChange(option)}
            disabled={loading}
          >
            {t(SUMMARY_STYLE_LABELS[option])}
          </button>
        ))}
      </div>

      {error && <p className="mt-3 text-[12px] text-red-600">{error}</p>}

      {loading ? (
        <p className="mt-3 text-[13px] text-[var(--muted)]">
          {progress ? t("生成中 {v0}…", { v0: progress }) : t("生成摘要中…")}
        </p>
      ) : hasSummary ? (
        <p className="mt-3 whitespace-pre-wrap text-[13px] leading-6">{summary}</p>
      ) : (
        !error && <p className="mt-3 text-[12px] text-[var(--muted)]">{t("选择风格后点击下方按钮生成摘要。")}</p>
      )}

      <div className="mt-3 flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={onGenerate}
        >
          <Sparkles size={14} />
          {loading ? t("生成中…") : hasSummary ? t("重新生成") : t("生成摘要")}
        </Button>
        {hasSummary && !loading && (
          <Button size="sm" variant="ghost" onClick={() => void copy()}>
            <Copy size={14} /> {t("复制")}
          </Button>
        )}
      </div>
    </section>
  );
}
