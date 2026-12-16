import { useMemo, useState } from "react";
import { BookOpen, Download, Pencil, Search, Trash2, X } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { zhCN } from "date-fns/locale";
import { useAppStore } from "../../store/useAppStore";
import { Button } from "../../shared/ui/Button";
import { displayText } from "../../lib/zhConvert";
import { exportNotes } from "./noteExport";

export function NotesView() {
  const notes = useAppStore((s) => s.notes);
  const updateNote = useAppStore((s) => s.updateNote);
  const deleteNote = useAppStore((s) => s.deleteNote);
  const openNote = useAppStore((s) => s.openNote);
  const showToast = useAppStore((s) => s.showToast);
  const convert = useAppStore((s) => s.settings.convertTraditional);
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [exporting, setExporting] = useState(false);

  const term = query.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!term) return notes;
    return notes.filter((note) =>
      [note.quote, note.articleTitle, note.feedTitle].some((text) =>
        text.toLowerCase().includes(term),
      ),
    );
  }, [notes, term]);

  const startEditing = (id: string, quote: string) => {
    setEditingId(id);
    setDraft(quote);
  };

  const saveEditing = async (id: string) => {
    await updateNote(id, draft);
    setEditingId(null);
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await exportNotes(visible);
    } catch (error) {
      showToast(`导出笔记失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1600px] px-4 py-5 md:px-8 md:py-7">
        {notes.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border)] px-6 py-14 text-center text-[var(--muted)]">
            <p className="text-sm">还没有笔记</p>
            <p className="mt-2 text-xs">打开一篇文章，划选想保留的内容试试。</p>
          </div>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索笔记、原文或订阅源…"
                  aria-label="搜索笔记"
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] py-1.5 pl-8 pr-7 text-xs outline-none focus:border-[var(--accent)]"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
                    aria-label="清除搜索"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              <Button size="sm" disabled={exporting || visible.length === 0} onClick={() => void handleExport()}>
                <Download size={14} />
                {exporting ? "导出中…" : `导出 ${visible.length} 条`}
              </Button>
            </div>

            {visible.length === 0 ? (
              <p className="px-4 py-10 text-center text-[var(--muted)]">没有匹配的笔记</p>
            ) : (
              <div className="space-y-3">
                {visible.map((note) => (
                  <article key={note.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
                    {editingId === note.id ? (
                      <textarea
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        rows={4}
                        className="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] p-2 text-[14px] leading-[1.8] outline-none focus:border-[var(--accent)]"
                      />
                    ) : (
                      <blockquote className="whitespace-pre-wrap border-l-2 border-[var(--accent)] pl-3 text-[14px] leading-[1.8]">
                        {displayText(note.quote, convert)}
                      </blockquote>
                    )}
                    <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--muted)]">
                      <span className="max-w-full truncate font-medium text-[var(--text)]">
                        {displayText(note.articleTitle, convert)}
                      </span>
                      <span>·</span>
                      <span className="max-w-[240px] truncate">{displayText(note.feedTitle, convert)}</span>
                      <span>·</span>
                      <span>{formatDistanceToNow(note.createdAt, { addSuffix: true, locale: zhCN })}</span>
                    </div>
                    <div className="mt-3 flex items-center justify-end gap-2">
                      {editingId === note.id ? (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                            取消
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={!draft.trim()}
                            onClick={() => void saveEditing(note.id)}
                          >
                            保存
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => void openNote(note.id)}>
                            <BookOpen size={14} /> 打开原文
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label="编辑笔记"
                            title="编辑笔记"
                            onClick={() => startEditing(note.id, note.quote)}
                          >
                            <Pencil size={14} />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                            aria-label="删除笔记"
                            title="删除笔记"
                            onClick={() => void deleteNote(note.id)}
                          >
                            <Trash2 size={14} />
                          </Button>
                        </>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
