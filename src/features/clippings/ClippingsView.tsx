import { useMemo, useState, type ReactNode } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { ExternalLink, FileCode2, FileText, Image, Link2, Play, Plus, Trash2, Video, X } from "lucide-react";
import { Button } from "../../shared/ui/Button";
import { Input } from "../../shared/ui/Input";
import { useAppStore } from "../../store/useAppStore";
import { isTauri, openExternalUrl, openLocalFile } from "../../lib/db";
import { cn } from "../../lib/cn";
import { safeJsonArray } from "../../lib/utils";
import type { Clipping, ClippingKind } from "../../types";
import { ClippingEditor } from "./ClippingEditor";
import { emptyClippingDraft, type ClippingDraft } from "./shareCapture";

const KIND_ICONS: Record<ClippingKind, typeof Link2> = {
  link: Link2,
  image: Image,
  video: Video,
  note: FileText,
  pdf: FileText,
  html: FileCode2,
};

const KIND_LABELS: Record<ClippingKind, string> = {
  link: "链接",
  image: "图片",
  video: "视频",
  note: "文本",
  pdf: "PDF",
  html: "正文快照",
};

const FILTERS: Array<{ value: ClippingKind | "all"; label: string }> = [
  { value: "all", label: "全部" },
  { value: "link", label: "链接" },
  { value: "image", label: "图片" },
  { value: "video", label: "视频" },
  { value: "note", label: "文本" },
  { value: "pdf", label: "PDF" },
  { value: "html", label: "正文" },
];

function mediaUrl(path: string): string {
  return isTauri() && path ? convertFileSrc(path) : path;
}

function normalizeTag(tag: string): string {
  // Early builds wrote "Chrome+剪藏"; normalize for display so old clips match new ones.
  return tag === "Chrome+剪藏" ? "Chrome 剪藏" : tag;
}

function domainFromUrl(value: string): string {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return "本地剪藏";
  }
}

function openClipFile(path: string): void {
  void openLocalFile(path).catch((error: unknown) => {
    useAppStore.setState({
      toast: `打开失败：${error instanceof Error ? error.message : String(error)}`,
    });
  });
}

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
              <h1 className="text-base font-medium">剪藏</h1>
              <p className="mt-1 text-xs text-[var(--muted)]">链接、截图、视频、文本、PDF 和正文，按类型预览</p>
            </div>
            <Button variant="primary" size="sm" onClick={() => setDraft(emptyClippingDraft())}>
              <Plus size={14} /> 添加链接
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {embedded && (
            <Button variant="primary" size="sm" onClick={() => setDraft(emptyClippingDraft())}>
              <Plus size={14} /> 添加
            </Button>
          )}
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索剪藏" className="max-w-[180px]" />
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
            <p className="text-sm font-medium">没有匹配的剪藏</p>
            <p className="text-xs text-[var(--muted)]">在分享菜单里选择 Foxnest，或手动添加链接</p>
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
          <button onClick={() => void openExternalUrl(item.url)} className="rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--border)]" title="查看原始链接">
            <ExternalLink size={14} />
          </button>
        )}
        <button onClick={onDelete} className="rounded-md p-1.5 text-[var(--muted)] hover:bg-red-50 hover:text-red-600" title="删除剪藏" aria-label="删除剪藏">
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}

function PreviewThumb({ item, onOpen }: { item: Clipping; onOpen: () => void }) {
  const Icon = KIND_ICONS[item.kind] ?? Link2;
  const localSrc = item.mediaPath ? mediaUrl(item.mediaPath) : "";
  const imageSrc = item.kind === "image" ? localSrc || item.url : "";
  const videoSrc = item.kind === "video" ? localSrc || item.url : "";
  const [imageFailed, setImageFailed] = useState(false);

  if (item.kind === "image" && imageSrc && !imageFailed) {
    return (
      <button onClick={onOpen} className="relative h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--accent-soft)]" title="预览图片">
        <img src={imageSrc} alt="" className="h-full w-full object-cover" onError={() => setImageFailed(true)} />
        <span className="absolute bottom-0 right-0 rounded-tl bg-black/60 px-1 text-[8px] text-white">
          {item.mediaPath ? "截图" : "图片"}
        </span>
      </button>
    );
  }

  if (item.kind === "video" && videoSrc) {
    return (
      <button onClick={onOpen} className="relative h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-[var(--border)] bg-black" title="预览视频">
        <video src={`${videoSrc}#t=0.1`} muted preload="metadata" playsInline className="h-full w-full object-cover" />
        <span className="absolute inset-0 flex items-center justify-center bg-black/20">
          <span className="rounded-full bg-black/60 p-1 text-white"><Play size={12} fill="currentColor" /></span>
        </span>
      </button>
    );
  }

  if (item.kind === "pdf") {
    return (
      <button onClick={onOpen} className="flex h-14 w-20 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--border)] bg-red-50 text-red-600" title="预览 PDF">
        <FileText size={18} />
        <span className="text-[9px] font-medium">PDF 文档</span>
      </button>
    );
  }

  if (item.kind === "html" || item.kind === "note") {
    return (
      <button onClick={onOpen} className="flex h-14 w-20 shrink-0 flex-col justify-center gap-1 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--accent-soft)]/50 px-2 text-left" title="预览内容">
        <span className="flex items-center gap-1 text-[var(--accent)]">
          {item.kind === "html" ? <FileCode2 size={13} /> : <FileText size={13} />}
          <span className="text-[9px] font-medium">{item.kind === "html" ? "正文快照" : "文本"}</span>
        </span>
        <span className="line-clamp-2 text-[9px] leading-tight text-[var(--muted)]">
          {item.summary.replace(/\s+/g, " ").trim() || item.title}
        </span>
      </button>
    );
  }

  return (
    <button onClick={onOpen} className="flex h-14 w-20 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--accent-soft)]/50 text-[var(--accent)]" title="查看链接剪藏">
      <Icon size={16} />
      <span className="max-w-full truncate px-1 text-[9px] text-[var(--muted)]">{domainFromUrl(item.url)}</span>
    </button>
  );
}

function ClippingPreview({
  item,
  onClose,
  onDelete,
}: {
  item: Clipping | null;
  onClose: () => void;
  onDelete: () => void;
}) {
  if (!item) return null;

  const Icon = KIND_ICONS[item.kind] ?? Link2;
  const localSrc = item.mediaPath ? mediaUrl(item.mediaPath) : "";
  const tags = safeJsonArray(item.tags).map(normalizeTag);
  let content: ReactNode = (
    <div className="flex flex-col items-center gap-2 text-sm text-[var(--muted)]">
      <Icon size={28} />
      <span>该剪藏没有可预览的本地文件或链接</span>
    </div>
  );

  if (item.kind === "image" && (localSrc || item.url)) {
    content = <img src={localSrc || item.url} alt={item.title} className="max-h-[72vh] max-w-full object-contain" />;
  } else if (item.kind === "video" && (localSrc || item.url)) {
    content = <video controls src={localSrc || item.url} className="max-h-[72vh] max-w-full" />;
  } else if (item.kind === "pdf" && localSrc) {
    content = (
      <object data={localSrc} type="application/pdf" className="h-[72vh] w-full rounded-lg border border-[var(--border)]">
        <div className="p-6 text-center text-sm text-[var(--muted)]">无法内嵌显示，请用系统应用打开</div>
      </object>
    );
  } else if (item.kind === "html" && localSrc) {
    // Snapshots are untrusted HTML: no scripts, forms, plugins or top-level
    // navigation. An empty sandbox gives the document an opaque origin.
    content = <iframe src={localSrc} title={item.title} sandbox="" referrerPolicy="no-referrer" className="h-[72vh] w-full rounded-lg border border-[var(--border)] bg-white" />;
  } else if (item.kind === "note") {
    // Text clips store their content in summary; title is often a truncated
    // copy of the same text, so show the body once without a heading.
    content = (
      <div className="w-full max-w-2xl space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex items-center gap-2 text-[var(--accent)]">
          <Icon size={16} />
          <span className="text-[11px]">{KIND_LABELS[item.kind]}</span>
        </div>
        <p className="whitespace-pre-wrap break-words text-[13px] leading-6">{item.summary || item.title || "无文本内容"}</p>
      </div>
    );
  } else if (item.kind === "link") {
    content = (
      <div className="w-full max-w-2xl space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex items-center gap-2 text-[var(--accent)]">
          <Icon size={16} />
          <span className="text-[11px]">{KIND_LABELS[item.kind]}</span>
        </div>
        <p className="text-sm font-medium">{item.title}</p>
        <p className="whitespace-pre-wrap break-words text-[13px] leading-6">{item.summary || "无摘要内容"}</p>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{item.kind === "note" ? "文本剪藏" : item.title}</p>
            <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">
              {KIND_LABELS[item.kind]} · {item.url || "本地剪藏"}
            </p>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--border)]" title="关闭预览" aria-label="关闭预览">
            <X size={16} />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[var(--bg)] p-4">{content}</div>
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-4 py-3">
          <div className="flex flex-wrap gap-1">
            {tags.map((tag) => (
              <span key={tag} className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--accent)]">{tag}</span>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {item.url && (
              <Button variant="outline" size="sm" onClick={() => void openExternalUrl(item.url)}>
                <ExternalLink size={13} /> 原始链接
              </Button>
            )}
            {item.mediaPath && (
              <Button variant="outline" size="sm" onClick={() => openClipFile(item.mediaPath)}>
                系统应用打开
              </Button>
            )}
            <Button variant="danger" size="sm" onClick={onDelete}>
              <Trash2 size={13} /> 删除
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}
