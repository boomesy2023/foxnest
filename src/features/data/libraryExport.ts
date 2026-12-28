import { getDb } from "../../lib/db";
import { saveTextFile } from "../../lib/saveTextFile";
import { stripHtml } from "../../lib/utils";
import type { ClippingKind } from "../../types";
import { t } from "../../i18n";

const MD_FILTERS = [{ name: "Markdown", extensions: ["md"] }];

export interface ArchiveArticle {
  feedTitle: string;
  title: string;
  link: string;
  author: string;
  publishedAt: number;
  isRead: number;
  isStarred: number;
  summary: string;
  /** Plain-text article body; full text is preferred over the feed excerpt. */
  body: string;
}

export interface ArchiveNote {
  articleTitle: string;
  feedTitle: string;
  quote: string;
  createdAt: number;
}

export interface ArchiveClipping {
  kind: ClippingKind;
  title: string;
  url: string;
  summary: string;
  tags: string;
  source: string;
  createdAt: number;
}

export interface LibraryArchive {
  articles: ArchiveArticle[];
  notes: ArchiveNote[];
  clippings: ArchiveClipping[];
}

/** Local calendar date (YYYY-MM-DD), avoiding UTC day shifts for CJK users. */
function isoDate(timestamp: number): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function escapeMd(text: string): string {
  return text.replace(/^#/gm, "\\#").trim();
}

/** Render the whole library as a single human-readable Markdown document. Pure. */
export function libraryToMarkdown(archive: LibraryArchive, now = Date.now()): string {
  const lines: string[] = [
    t("# Foxnest 阅读归档"),
    "",
    t("导出时间：{v0}", { v0: new Date(now).toLocaleString("zh-CN") }),
    t("文章 {v0} 篇 · 笔记 {v1} 条 · 剪藏 {v2} 条", { v0: archive.articles.length, v1: archive.notes.length, v2: archive.clippings.length }),
    "",
    t("这份归档是纯文本格式，可用任何 Markdown 编辑器打开。媒体文件（图片/视频/播客音频）不包含在内；完整可恢复的备份请使用 JSON 备份。"),
    "",
    "---",
    "",
    t("## 文章"),
    "",
  ];

  for (const article of archive.articles) {
    lines.push(`### ${escapeMd(article.title) || t("无标题")}`, "");
    const meta: string[] = [];
    if (article.feedTitle) meta.push(t("订阅源：{v0}", { v0: article.feedTitle }));
    if (article.author) meta.push(t("作者：{v0}", { v0: article.author }));
    if (article.publishedAt) meta.push(t("发布：{v0}", { v0: isoDate(article.publishedAt) }));
    const flags = [article.isRead ? t("已读") : t("未读"), article.isStarred ? t("收藏") : ""].filter(Boolean);
    if (flags.length) meta.push(flags.join(" · "));
    if (meta.length) lines.push(meta.join(" ｜ "), "");
    if (article.link) lines.push(t("原文：{v0}", { v0: article.link }), "");
    const body = escapeMd(article.body);
    if (body) lines.push(body, "");
    lines.push("---", "");
  }

  lines.push(t("## 笔记"), "");
  if (archive.notes.length === 0) {
    lines.push(t("（无）"), "");
  }
  for (const note of archive.notes) {
    lines.push(`### ${escapeMd(note.articleTitle) || t("无标题")}`, "");
    for (const line of note.quote.split("\n")) lines.push(`> ${line}`);
    lines.push("");
    const meta = [note.feedTitle && t("订阅源：{v0}", { v0: note.feedTitle }), note.createdAt && t("记录：{v0}", { v0: isoDate(note.createdAt) })].filter(Boolean);
    if (meta.length) lines.push(meta.join(" ｜ "), "");
    lines.push("---", "");
  }

  lines.push(t("## 剪藏"), "");
  if (archive.clippings.length === 0) {
    lines.push(t("（无）"), "");
  }
  for (const clipping of archive.clippings) {
    lines.push(`### ${escapeMd(clipping.title) || t("无标题")}`, "");
    lines.push(t("类型：{v0} ｜ 来源：{v1} ｜ 时间：{v2}", { v0: clipping.kind, v1: clipping.source || t("未知"), v2: isoDate(clipping.createdAt) }), "");
    if (clipping.url) lines.push(t("链接：{v0}", { v0: clipping.url }), "");
    if (clipping.tags) {
      lines.push(t("标签：{v0}", { v0: clipping.tags }), "");
    }
    if (clipping.summary) lines.push(stripHtml(clipping.summary), "");
    lines.push("---", "");
  }

  return lines.join("\n");
}

/** Read the full library from SQLite (no in-memory 500-row cap) and export Markdown. */
export async function exportLibraryMarkdown(): Promise<boolean> {
  const db = await getDb();
  const [articleRows, noteRows, clippingRows] = await Promise.all([
    db.select<
      {
        feed_title: string;
        title: string;
        link: string | null;
        author: string | null;
        published_at: number;
        is_read: number;
        is_starred: number;
        summary: string;
        full_content: string;
        content: string;
        full_content_html: string;
        content_html: string;
      }[]
    >(
      `SELECT COALESCE(f.title, '') AS feed_title, a.title, a.link, a.author,
              a.published_at, a.is_read, a.is_starred, a.summary,
              a.full_content, a.content, a.full_content_html, a.content_html
         FROM articles a LEFT JOIN feeds f ON f.id = a.feed_id
        ORDER BY a.published_at DESC`,
    ),
    db.select<
      { article_title: string; feed_title: string; quote: string; created_at: number }[]
    >(
      `SELECT COALESCE(a.title, '') AS article_title, COALESCE(f.title, '') AS feed_title,
              c.summary AS quote, c.created_at
         FROM clippings c
         LEFT JOIN articles a ON a.id = c.article_id
         LEFT JOIN feeds f ON f.id = a.feed_id
        WHERE c.kind = 'note'
        ORDER BY c.created_at DESC`,
    ),
    db.select<
      {
        kind: string;
        title: string;
        url: string;
        summary: string;
        tags: string;
        source: string;
        created_at: number;
      }[]
    >("SELECT * FROM clippings WHERE kind <> 'note' ORDER BY created_at DESC"),
  ]);

  const archive: LibraryArchive = {
    articles: articleRows.map((row) => ({
      feedTitle: row.feed_title,
      title: row.title,
      link: row.link ?? "",
      author: row.author ?? "",
      publishedAt: row.published_at,
      isRead: row.is_read,
      isStarred: row.is_starred,
      summary: row.summary ?? "",
      body: row.full_content || row.content || stripHtml(row.full_content_html || row.content_html || ""),
    })),
    notes: noteRows.map((row) => ({
      articleTitle: row.article_title,
      feedTitle: row.feed_title,
      quote: row.quote,
      createdAt: row.created_at,
    })),
    clippings: clippingRows.map((row) => ({
      kind: row.kind as ClippingKind,
      title: row.title,
      url: row.url,
      summary: row.summary,
      tags: row.tags,
      source: row.source,
      createdAt: row.created_at,
    })),
  };

  return saveTextFile({
    defaultName: `foxnest-library-${new Date().toISOString().slice(0, 10)}.md`,
    content: libraryToMarkdown(archive),
    mimeType: "text/markdown;charset=utf-8",
    filters: MD_FILTERS,
  });
}
