import { useMemo, useState } from "react";
import { ExternalLink, Plus, Trash2 } from "lucide-react";
import { Button } from "../../shared/ui/Button";
import { Input } from "../../shared/ui/Input";
import { useAppStore } from "../../store/useAppStore";
import { openExternalUrl } from "../../lib/db";
import { cn } from "../../lib/cn";
import { safeJsonArray } from "../../lib/utils";
import type { Clipping, ClippingKind } from "../../types";
import { ClippingEditor } from "./ClippingEditor";
import { emptyClippingDraft, type ClippingDraft } from "./shareCapture";import { t } from "../../i18n";

import {
  ClippingPreview,
  PreviewThumb,
  domainFromUrl,
  normalizeTag,
} from "./clippingUi";

const FILTERS: Array<{ value: ClippingKind | "all"; label: string }> = [
  { value: "all", label: t("全部") },
  { value: "link", label: t("链接") },
  { value: "image", label: t("图片") },
  { value: "video", label: t("视频") },
  { value: "note", label: t("文本") },
  { value: "pdf", label: "PDF" },
  { value: "html", label: t("正文") },
];

export function ClippingsView({ embedded = false }: { embedded?: boolean }) {
  const clippings = useAppStore((s) => s.clippings);
  const deleteClipping = useAppStore((s) => s.deleteClipping);
  const [filter, setFilter] = useState<ClippingKind | "all">("all");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<ClippingDraft | null>(null);
  const [preview, setPreview] = useState<Clipping | null>(null);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return clippings.filter((item) => {
      if (filter !== "all" && item.kind !== filter) return false;
      if (!needle) return true;
      const tags = safeJsonArray(item.tags).join(" ");
      return `${item.title} ${item.summary} ${item.url} ${tags}`.toLowerCase().includes(needle);
    });
  }, [clippings, filter, query]);

  return (
    <div className={cn("h-full overflow-y-auto", embedded ? "px-3 py-3 md:px-6" : "px-4 py-5 md:px-8 md:py-7")}>
      <div className="mx-auto max-w-3xl space-y-3">
        {!embedded && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-base font-medium">{t("剪藏")}</h1>
              <p className="mt-1 text-xs text-[var(--muted)]">{t("链接、截图、视频、文本、PDF 和正文，按类型预览")}</p>
            </div>
            <Button variant="primary" size="sm" onClick={() => setDraft(emptyClippingDraft())}>
              <Plus size={14} /> {t("添加链接")}
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {embedded && (
            <Button variant="primary" size="sm" onClick={() => setDraft(emptyClippingDraft())}>
              <Plus size={14} /> {t("添加")}
            </Button>
          )}
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("搜索剪藏")} className="max-w-[180px]" />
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

        {visible.length === 0 && (
          <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-center">
            <p className="text-sm font-medium">{t("没有匹配的剪藏")}</p>
            <p className="text-xs text-[var(--muted)]">{t("在分享菜单里选择 Foxnest，或手动添加链接")}</p>
          </div>
        )}

        <div className="divide-y divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          {visible.map((item) => (
            <ClippingRow
              key={item.id}
              item={item}
              onPreview={() => setPreview(item)}
              onDelete={() => void deleteClipping(item.id)}
            />
          ))}
        </div>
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

function ClippingRow({
  item,
  onPreview,
  onDelete,
}: {
  item: Clipping;
  onPreview: () => void;
  onDelete: () => void;
}) {
  const tags = safeJsonArray(item.tags).map(normalizeTag);
  const domain = item.url ? domainFromUrl(item.url) : "";
  const excerpt = item.summary.replace(/\s+/g, " ").trim();

  return (
    <div className="group flex items-center gap-3 px-3 py-2.5 hover:bg-[var(--accent-soft)]/40">
      <PreviewThumb item={item} onOpen={onPreview} />
      <button onClick={onPreview} className="min-w-0 flex-1 text-left">
        <p className="truncate text-[13px] font-medium">{item.title}</p>
        <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">
          {new Date(item.createdAt).toLocaleString("zh-CN")} · {item.source}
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
        {item.url && (
          <button onClick={() => void openExternalUrl(item.url)} className="rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--border)]" title={t("查看原始链接")}>
            <ExternalLink size={14} />
          </button>
        )}
        <button onClick={onDelete} className="rounded-md p-1.5 text-[var(--muted)] hover:bg-red-50 hover:text-red-600" title={t("删除剪藏")} aria-label={t("删除剪藏")}>
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}
