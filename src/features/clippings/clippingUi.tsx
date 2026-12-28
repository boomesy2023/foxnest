import { useState, type ReactNode } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { ExternalLink, FileCode2, FileText, Image, Link2, Play, Trash2, Video, X } from "lucide-react";
import { Button } from "../../shared/ui/Button";
import { useAppStore } from "../../store/useAppStore";
import { isTauri, openExternalUrl, openLocalFile } from "../../lib/db";
import { safeJsonArray } from "../../lib/utils";
import type { Clipping, ClippingKind } from "../../types";
import { t } from "../../i18n";

export const KIND_ICONS: Record<ClippingKind, typeof Link2> = {
  link: Link2,
  image: Image,
  video: Video,
  note: FileText,
  pdf: FileText,
  html: FileCode2,
};

export const KIND_LABELS: Record<ClippingKind, string> = {
  link: t("链接"),
  image: t("图片"),
  video: t("视频"),
  note: t("文本"),
  pdf: "PDF",
  html: t("正文快照"),
};

export function mediaUrl(path: string): string {
  return isTauri() && path ? convertFileSrc(path) : path;
}

export function normalizeTag(tag: string): string {
  // Early builds wrote "Chrome+剪藏"; normalize for display so old clips match new ones.
  return tag === t("Chrome+剪藏") ? t("Chrome 剪藏") : tag;
}

export function domainFromUrl(value: string): string {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return t("本地剪藏");
  }
}

export function openClipFile(path: string): void {
  void openLocalFile(path).catch((error: unknown) => {
    useAppStore.setState({
      toast: t("打开失败：{v0}", { v0: error instanceof Error ? error.message : String(error) }),
    });
  });
}

export function PreviewThumb({ item, onOpen }: { item: Clipping; onOpen: () => void }) {
  const Icon = KIND_ICONS[item.kind] ?? Link2;
  const localSrc = item.mediaPath ? mediaUrl(item.mediaPath) : "";
  const imageSrc = item.kind === "image" ? localSrc || item.url : "";
  const videoSrc = item.kind === "video" ? localSrc || item.url : "";
  const [imageFailed, setImageFailed] = useState(false);

  if (item.kind === "image" && imageSrc && !imageFailed) {
    return (
      <button onClick={onOpen} className="relative h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--accent-soft)]" title={t("预览图片")}>
        <img src={imageSrc} alt="" className="h-full w-full object-cover" onError={() => setImageFailed(true)} />
        <span className="absolute bottom-0 right-0 rounded-tl bg-black/60 px-1 text-[8px] text-white">
          {item.mediaPath ? t("截图") : t("图片")}
        </span>
      </button>
    );
  }

  if (item.kind === "video" && videoSrc) {
    return (
      <button onClick={onOpen} className="relative h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-[var(--border)] bg-black" title={t("预览视频")}>
        <video src={`${videoSrc}#t=0.1`} muted preload="metadata" playsInline className="h-full w-full object-cover" />
        <span className="absolute inset-0 flex items-center justify-center bg-black/20">
          <span className="rounded-full bg-black/60 p-1 text-white"><Play size={12} fill="currentColor" /></span>
        </span>
      </button>
    );
  }

  if (item.kind === "pdf") {
    return (
      <button onClick={onOpen} className="flex h-14 w-20 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--border)] bg-red-50 text-red-600" title={t("预览 PDF")}>
        <FileText size={18} />
        <span className="text-[9px] font-medium">{t("PDF 文档")}</span>
      </button>
    );
  }

  if (item.kind === "html" || item.kind === "note") {
    return (
      <button onClick={onOpen} className="flex h-14 w-20 shrink-0 flex-col justify-center gap-1 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--accent-soft)]/50 px-2 text-left" title={t("预览内容")}>
        <span className="flex items-center gap-1 text-[var(--accent)]">
          {item.kind === "html" ? <FileCode2 size={13} /> : <FileText size={13} />}
          <span className="text-[9px] font-medium">{item.kind === "html" ? t("正文快照") : t("文本")}</span>
        </span>
        <span className="line-clamp-2 text-[9px] leading-tight text-[var(--muted)]">
          {item.summary.replace(/\s+/g, " ").trim() || item.title}
        </span>
      </button>
    );
  }

  return (
    <button onClick={onOpen} className="flex h-14 w-20 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--accent-soft)]/50 text-[var(--accent)]" title={t("查看链接剪藏")}>
      <Icon size={16} />
      <span className="max-w-full truncate px-1 text-[9px] text-[var(--muted)]">{domainFromUrl(item.url)}</span>
    </button>
  );
}

export function ClippingPreview({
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
      <span>{t("该剪藏没有可预览的本地文件或链接")}</span>
    </div>
  );

  if (item.kind === "image" && (localSrc || item.url)) {
    content = <img src={localSrc || item.url} alt={item.title} className="max-h-[72vh] max-w-full object-contain" />;
  } else if (item.kind === "video" && (localSrc || item.url)) {
    content = <video controls src={localSrc || item.url} className="max-h-[72vh] max-w-full" />;
  } else if (item.kind === "pdf" && localSrc) {
    content = (
      <object data={localSrc} type="application/pdf" className="h-[72vh] w-full rounded-lg border border-[var(--border)]">
        <div className="p-6 text-center text-sm text-[var(--muted)]">{t("无法内嵌显示，请用系统应用打开")}</div>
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
        <p className="whitespace-pre-wrap break-words text-[13px] leading-6">{item.summary || item.title || t("无文本内容")}</p>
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
        <p className="whitespace-pre-wrap break-words text-[13px] leading-6">{item.summary || t("无摘要内容")}</p>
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
            <p className="truncate text-sm font-medium">{item.kind === "note" ? t("文本剪藏") : item.title}</p>
            <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">
              {KIND_LABELS[item.kind]} · {item.url || t("本地剪藏")}
            </p>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-[var(--muted)] hover:bg-[var(--border)]" title={t("关闭预览")} aria-label={t("关闭预览")}>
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
                <ExternalLink size={13} /> {t("原始链接")}
              </Button>
            )}
            {item.mediaPath && (
              <Button variant="outline" size="sm" onClick={() => openClipFile(item.mediaPath)}>
                {t("系统应用打开")}
              </Button>
            )}
            <Button variant="danger" size="sm" onClick={onDelete}>
              <Trash2 size={13} /> {t("删除")}
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}
