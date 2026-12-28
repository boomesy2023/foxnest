import { useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { FileUp, X } from "lucide-react";
import { Button } from "../../shared/ui/Button";
import { Input } from "../../shared/ui/Input";
import { useAppStore } from "../../store/useAppStore";
import { fetchUrl, isTauri } from "../../lib/db";
import { makeId } from "../../lib/utils";
import { pickAndSaveClippingFile, type ManualMediaKind } from "../../lib/clippingFiles";
import type { Clipping, ClippingKind } from "../../types";
import { KIND_LABELS } from "./clippingUi";
import type { ClippingDraft } from "./shareCapture";
import { t } from "../../i18n";

interface Props {
  draft: ClippingDraft | null;
  onClose: () => void;
}

const ALL_KINDS: ClippingKind[] = ["link", "note", "image", "video", "pdf", "html"];

const BODY_KINDS = new Set<ClippingKind>(["note", "html"]);
const MEDIA_KINDS = new Set<ClippingKind>(["image", "video", "pdf"]);

function previewUrl(path: string): string {
  return isTauri() && path ? convertFileSrc(path) : path;
}

function metaContent(html: string, property: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const direct = doc.querySelector(`meta[property="${property}"], meta[name="${property}"]`);
  return direct?.getAttribute("content")?.trim() || "";
}

/** Build an editor draft from an existing clipping so it can be edited in place. */
export function draftFromClipping(item: Clipping): ClippingDraft {
  return {
    kind: item.kind,
    title: item.title,
    url: item.url,
    summary: item.summary,
    mediaPath: item.mediaPath,
    mimeType: item.mimeType,
    source: item.source,
    articleId: item.articleId,
    editId: item.id,
  };
}

export function ClippingEditor({ draft, onClose }: Props) {
  const addClipping = useAppStore((s) => s.addClipping);
  const updateClipping = useAppStore((s) => s.updateClipping);
  const [form, setForm] = useState<ClippingDraft | null>(draft);
  const [tags, setTags] = useState("");
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    setForm(draft);
    setTags("");
  }, [draft]);

  useEffect(() => {
    if (!form || form.kind !== "link" || !form.url || form.title || form.editId) return;
    let cancelled = false;
    const loadMeta = async () => {
      try {
        const result = await fetchUrl(form.url, {}, 12);
        if (cancelled) return;
        const title = metaContent(result.body, "og:title") || metaContent(result.body, "twitter:title");
        const summary = metaContent(result.body, "og:description") || metaContent(result.body, "description");
        if (!title && !summary) return;
        setForm((current) => current ? {
          ...current,
          title: current.title || title || current.title,
          summary: current.summary || summary || current.summary,
        } : current);
      } catch {
        // Keep the URL-only draft when metadata cannot be fetched.
      }
    };
    void loadMeta();
    return () => { cancelled = true; };
  }, [form?.kind, form?.url, form?.title, form?.editId]);

  if (!form) return null;

  const setKind = (kind: ClippingKind) => {
    setForm((current) => current ? { ...current, kind } : current);
  };

  const pickFile = async () => {
    if (!form) return;
    const mediaKind: ManualMediaKind | null =
      form.kind === "image" ? "image"
      : form.kind === "video" ? "video"
      : form.kind === "pdf" ? "pdf"
      : form.kind === "html" && !form.url ? "html"
      : null;
    if (!mediaKind) return;
    setPicking(true);
    try {
      const saved = await pickAndSaveClippingFile(mediaKind);
      if (saved) {
        setForm((current) => current ? {
          ...current,
          mediaPath: saved.mediaPath,
          mimeType: saved.mimeType,
          title: current.title || saved.mediaPath.split(/[\\/]/).pop() || "",
        } : current);
      }
    } finally {
      setPicking(false);
    }
  };

  const save = async () => {
    const title = form.title.trim() || form.url.trim() || form.summary.trim().slice(0, 40) || t("未命名{v0}", { v0: KIND_LABELS[form.kind] });
    const tagsJson = JSON.stringify(tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean));

    if (form.editId) {
      await updateClipping(form.editId, {
        title,
        url: form.url.trim(),
        summary: form.summary.trim(),
      });
      onClose();
      return;
    }

    await addClipping({
      id: makeId("c_"),
      kind: form.kind,
      title,
      url: form.url.trim(),
      summary: form.summary.trim(),
      mediaPath: form.mediaPath,
      mimeType: form.mimeType,
      tags: tagsJson,
      source: form.source || "manual",
      articleId: form.articleId || "",
      createdAt: Date.now(),
    });
    onClose();
  };

  const isEdit = Boolean(form.editId);
  const showKindPicker = !isEdit;
  const showUrl = form.kind === "link" || form.kind === "html" || (!BODY_KINDS.has(form.kind) && !MEDIA_KINDS.has(form.kind));
  const showBody = BODY_KINDS.has(form.kind);
  const showMeta = Boolean(form.summary) && form.kind === "link";
  const showFilePicker = MEDIA_KINDS.has(form.kind) || (form.kind === "html" && !form.url);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] p-5 md:rounded-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">{isEdit ? t("编辑剪藏") : t("添加到剪藏")}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-[var(--muted)] hover:bg-[var(--accent-soft)]" aria-label={t("关闭")}>
            <X size={16} />
          </button>
        </div>

        {showKindPicker && (
          <div className="mt-4 flex flex-wrap gap-1">
            {ALL_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setKind(kind)}
                className={cnKindButton(form.kind === kind)}
              >
                {KIND_LABELS[kind]}
              </button>
            ))}
          </div>
        )}

        {form.kind === "image" && form.mediaPath && (
          <img src={previewUrl(form.mediaPath)} alt={t("预览")} className="mt-4 max-h-52 w-full rounded-lg border border-[var(--border)] object-contain" />
        )}
        {form.kind === "video" && form.mediaPath && (
          <video src={previewUrl(form.mediaPath)} controls className="mt-4 max-h-52 w-full rounded-lg border border-[var(--border)]" />
        )}
        {form.kind === "pdf" && form.mediaPath && (
          <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--accent-soft)]/40 px-3 py-2 text-xs text-[var(--muted)]">
            {t("已选择 PDF：")}{form.mediaPath.split(/[\\/]/).pop()}
          </div>
        )}
        {showFilePicker && (
          <div className="mt-3">
            <Button variant="ghost" size="sm" onClick={() => void pickFile()} disabled={picking || !isTauri()}>
              <FileUp size={14} />
              {picking ? t("正在保存文件…")
                : form.mediaPath ? t("重新选择文件")
                : isTauri() ? t("选择本地文件") : t("请在客户端选择文件")}
            </Button>
            {!isTauri() && (
              <p className="mt-1 text-[11px] text-[var(--muted)]">{t("网页版无法保存本地文件；图片/视频/PDF 请在桌面或 Android 客户端添加。")}</p>
            )}
          </div>
        )}

        <div className="mt-4 space-y-3">
          {!showBody && (
            <label className="block text-xs text-[var(--muted)]">
              {t("标题")}
              <Input className="mt-1" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder={t("给这条收藏起个名字")} autoFocus />
            </label>
          )}
          {showUrl && (
            <label className="block text-xs text-[var(--muted)]">
              {form.kind === "html" ? t("网页地址（可选，留空则从本地选文件）") : t("链接")}
              <Input className="mt-1" value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder="https://" />
            </label>
          )}
          {showBody && (
            <label className="block text-xs text-[var(--muted)]">
              {form.kind === "note" ? t("内容") : t("正文")}
              <textarea
                className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13px] leading-relaxed text-[var(--text)] outline-none focus:border-[var(--accent)]"
                rows={6}
                value={form.summary}
                onChange={(event) => setForm({ ...form, summary: event.target.value })}
                placeholder={form.kind === "note" ? t("写点什么……") : t("粘贴文章正文……")}
                autoFocus
              />
            </label>
          )}
          {showMeta && (
            <label className="block text-xs text-[var(--muted)]">
              {t("摘要")}
              <textarea
                className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                rows={3}
                value={form.summary}
                onChange={(event) => setForm({ ...form, summary: event.target.value })}
              />
            </label>
          )}
          <label className="block text-xs text-[var(--muted)]">
            {t("标签（逗号分隔）")}
            <Input className="mt-1" value={tags} onChange={(event) => setTags(event.target.value)} placeholder={t("例如：灵感, 设计")} />
          </label>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{t("取消")}</Button>
          <Button variant="primary" onClick={() => void save()} disabled={picking}>
            {isEdit ? t("保存修改") : t("保存")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function cnKindButton(active: boolean): string {
  return [
    "rounded-md px-2.5 py-1.5 text-xs",
    active
      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
      : "text-[var(--muted)] hover:bg-[var(--accent-soft)]/60",
  ].join(" ");
}
