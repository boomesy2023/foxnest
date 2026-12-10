import { getDb } from "../../lib/db";
import type { Article } from "../../types";
import { toArticle, type ArticleRow } from "./articleRepo";

export interface SearchHit {
  article: Article;
  /** Text around the first match, shown instead of the summary. */
  snippet: string;
}

const SEARCHABLE_COLUMNS = ["a.title", "a.summary", "a.content", "a.full_content", "a.author"];

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function buildSnippet(article: Article, term: string): string {
  const needle = term.toLowerCase();
  // Title-only matches fall back to the summary, which reads better than
  // repeating the title under itself.
  for (const text of [article.summary, article.content, article.fullContent]) {
    if (!text) continue;
    const index = text.toLowerCase().indexOf(needle);
    if (index < 0) continue;
    const start = Math.max(0, index - 40);
    const end = Math.min(text.length, index + term.length + 80);
    const slice = text.slice(start, end).replace(/\s+/g, " ").trim();
    return `${start > 0 ? "…" : ""}${slice}${end < text.length ? "…" : ""}`;
  }
  return "";
}

/**
 * Substring search over locally stored article text. SQLite LIKE is used
 * instead of FTS so that short Chinese terms behave predictably; titles rank
 * above body matches.
 */
export async function searchArticles(query: string, limit = 200): Promise<SearchHit[]> {
  const term = query.trim();
  if (term.length < 2) return [];
  const db = await getDb();
  const pattern = `%${escapeLike(term)}%`;
  const rows = await db.select<ArticleRow[]>(
    `SELECT a.*, f.title AS feed_title
       FROM articles a JOIN feeds f ON a.feed_id = f.id
      WHERE ${SEARCHABLE_COLUMNS.map((column) => `${column} LIKE ? ESCAPE '\\'`).join(" OR ")}
      ORDER BY (a.title LIKE ? ESCAPE '\\') DESC, a.published_at DESC
      LIMIT ?`,
    [...SEARCHABLE_COLUMNS.map(() => pattern), pattern, limit],
  );
  return rows.map((row) => {
    const article = toArticle(row);
    return { article, snippet: buildSnippet(article, term) };
  });
}
