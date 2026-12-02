import { useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { Button } from "../../shared/ui/Button";
import { Input } from "../../shared/ui/Input";
import { useAppStore } from "../../store/useAppStore";
import { fetchUrl, isTauri } from "../../lib/db";
import { makeId } from "../../lib/utils";
import type { ClippingDraft } from "./shareCapture";

interface Props {
  draft: ClippingDraft | null;
  onClose: () => void;
}

function previewUrl(path: string): string {
  return isTauri() && path ? convertFileSrc(path) : path;
}

function metaContent(html: string, property: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const direct = doc.querySelector(`meta[property="${property}"], meta[name="${property}"]`);
  return direct?.getAttribute("content")?.trim() || "";
}

export function ClippingEditor({ draft, onClose }: Props) {
  const addClipping = useAppStore((s) => s.addClipping);
  const setPage = useAppStore((s) => s.setPage);
  const setFavoriteTab = useAppStore((s) => s.setFavoriteTab);
  const [form, setForm] = useState<ClippingDraft | null>(draft);
  const [tags, setTags] = useState("");

  useEffect(() => {
    setForm(draft);
    setTags("");
  }, [draft]);

  useEffect(() => {
    if (!form || form.kind !== "link" || !form.url || form.title) return;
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
  }, [form?.kind, form?.url, form?.title]);

  if (!form) return null;

  const save = async () => {
    const title = form.title.trim() || form.url.trim() || "未命名剪藏";
    await addClipping({
      id: makeId("c_"),
      kind: form.kind,
      title,
      url: form.url.trim(),
      summary: form.summary.trim(),
      mediaPath: form.mediaPath,
      mimeType: form.mimeType,
      tags: JSON.stringify(tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean)),
      source: form.source || "manual",
      createdAt: Date.now(),
    });
    setPage("favorites");
    setFavoriteTab("clippings");
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 md:items-center" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] p-5 md:rounded-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">保存到剪藏</h2>
          <button onClick={onClose} className="rounded-md p-1 text-[var(--muted)] hover:bg-[var(--accent-soft)]" aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        {form.kind === "image" && form.mediaPath && (
          <img src={previewUrl(form.mediaPath)} alt="预览" className="mt-4 max-h-52 w-full rounded-lg border border-[var(--border)] object-contain" />
        )}
        {form.kind === "video" && form.mediaPath && (
          <video src={previewUrl(form.mediaPath)} controls className="mt-4 max-h-52 w-full rounded-lg border border-[var(--border)]" />
        )}

        <div className="mt-4 space-y-3">
          <label className="block text-xs text-[var(--muted)]">
            标题
            <Input className="mt-1" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="给这条收藏起个名字" autoFocus />
          </label>
          {(form.kind === "link" || form.url) && (
            <label className="block text-xs text-[var(--muted)]">
              链接
              <Input className="mt-1" value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder="https://" />
            </label>
          )}
          {form.summary && (
            <label className="block text-xs text-[var(--muted)]">
              摘要
              <textarea
                className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                rows={3}
                value={form.summary}
                onChange={(event) => setForm({ ...form, summary: event.target.value })}
              />
            </label>
          )}
          <label className="block text-xs text-[var(--muted)]">
            标签（逗号分隔）
            <Input className="mt-1" value={tags} onChange={(event) => setTags(event.target.value)} placeholder="例如：灵感, 设计" />
          </label>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" onClick={() => void save()}>保存</Button>
        </div>
      </div>
    </div>
  );
}
