import { saveTextFile } from "../../lib/saveTextFile";
import type { NoteWithArticle } from "../../types";
import { t } from "../../i18n";

export function notesToMarkdown(notes: NoteWithArticle[]): string {
  const lines = [
    t("# Foxnest 笔记"),
    "",
    t("导出时间：{v0}", { v0: new Date().toLocaleString("zh-CN") }),
    "",
  ];
  for (const note of notes) {
    lines.push(
      `## ${note.articleTitle}`,
      "",
      ...note.quote.split("\n").map((line) => `> ${line}`),
      "",
      t("- 订阅源：{v0}", { v0: note.feedTitle }),
      t("- 记录时间：{v0}", { v0: new Date(note.createdAt).toLocaleString("zh-CN") }),
      "",
    );
  }
  return lines.join("\n");
}

export function exportNotes(notes: NoteWithArticle[]): Promise<boolean> {
  return saveTextFile({
    defaultName: `foxnest-notes-${new Date().toISOString().slice(0, 10)}.md`,
    content: notesToMarkdown(notes),
    mimeType: "text/markdown;charset=utf-8",
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
}
