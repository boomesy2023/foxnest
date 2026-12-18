import { getDb } from "../../lib/db";
import type { Note, NoteWithArticle } from "../../types";

/**
 * Notes are stored as kind='note' clippings. This module stays as a thin
 * read/write adapter so existing callers (store, export, dashboard) keep the
 * NoteWithArticle shape while the clippings table is the single source of truth.
 * The retired `notes` table is kept only so old backups can be imported and
 * migrated by db.ts on the next startup.
 */
interface NoteRow {
  id: string;
  quote: string;
  created_at: number;
  article_id: string;
  article_title: string;
  feed_title: string;
  article_published_at: number;
}

function toNote(row: NoteRow): NoteWithArticle {
  return {
    id: row.id,
    articleId: row.article_id ?? "",
    quote: row.quote,
    createdAt: row.created_at,
    articleTitle: row.article_title ?? "",
    feedTitle: row.feed_title ?? "",
    articlePublishedAt: row.article_published_at ?? 0,
  };
}

export async function listNotes(): Promise<NoteWithArticle[]> {
  const db = await getDb();
  const rows = await db.select<NoteRow[]>(
    `SELECT c.id, c.article_id, c.summary AS quote, c.created_at,
            COALESCE(a.title, '') AS article_title,
            COALESCE(f.title, '') AS feed_title,
            COALESCE(a.published_at, 0) AS article_published_at
       FROM clippings c
       LEFT JOIN articles a ON a.id = c.article_id
       LEFT JOIN feeds f ON f.id = a.feed_id
      WHERE c.kind = 'note'
        AND (c.article_id = '' OR c.article_id IN (SELECT id FROM articles))
      ORDER BY c.created_at DESC`,
  );
  return rows.map(toNote);
}

export async function insertNote(note: Note): Promise<void> {
  const db = await getDb();
  await db.execute(
    `INSERT INTO clippings (id, kind, title, summary, source, article_id, created_at)
     VALUES (?, 'note', '', ?, 'note', ?, ?)`,
    [note.id, note.quote, note.articleId, note.createdAt],
  );
}

export async function deleteNote(id: string): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM clippings WHERE id = ? AND kind = 'note'", [id]);
}

export async function updateNote(id: string, quote: string): Promise<void> {
  const db = await getDb();
  await db.execute("UPDATE clippings SET summary = ? WHERE id = ? AND kind = 'note'", [quote, id]);
}
