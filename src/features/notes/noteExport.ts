import { saveTextFile } from "../../lib/saveTextFile";
import type { NoteWithArticle } from "../../types";

export function notesToMarkdown(notes: NoteWithArticle[]): string {
  const lines = [
    "# Foxnest 笔记",
    "",
    `导出时间：${new Date().toLocaleString("zh-CN")}`,
    "",
  ];
  for (const note of notes) {
    lines.push(
      `## ${note.articleTitle}`,
      "",
      ...note.quote.split("\n").map((line) => `> ${line}`),
      "",
      `- 订阅源：${note.feedTitle}`,
      `- 记录时间：${new Date(note.createdAt).toLocaleString("zh-CN")}`,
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
