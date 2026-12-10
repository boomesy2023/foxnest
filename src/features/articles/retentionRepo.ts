import { getDb } from "../../lib/db";

const DAY_MS = 86_400_000;

/**
 * Articles considered disposable: read, unstarred, note-free and outside any
 * manual topic. Automatic topics are rebuilt from scratch, so their members
 * need no protection.
 */
const DISPOSABLE = `
  is_read = 1
  AND is_starred = 0
  AND id NOT IN (SELECT article_id FROM notes)
  AND id NOT IN (
    SELECT ta.article_id FROM topic_articles ta
    JOIN topics t ON t.id = ta.topic_id
    WHERE t.is_manual = 1
  )
`;

/** retentionDays <= 0 means "no age limit" (manual cleanup of everything disposable). */
function disposableFilter(retentionDays: number): { where: string; params: unknown[] } {
  if (retentionDays <= 0) return { where: DISPOSABLE, params: [] };
  return {
    where: `${DISPOSABLE} AND published_at < ?`,
    params: [Date.now() - retentionDays * DAY_MS],
  };
}

export interface StorageStats {
  articleCount: number;
  unreadCount: number;
  starredCount: number;
  noteCount: number;
  clippingCount: number;
  manualTopicCount: number;
  /** Rough size of stored article text in bytes (UTF-16 estimate). */
  contentBytes: number;
  oldestPublishedAt: number;
}

export async function getStorageStats(): Promise<StorageStats> {
  const db = await getDb();
  const [articles, notes, clippings, topics] = await Promise.all([
    db.select<
      {
        total: number;
        unread: number;
        starred: number;
        bytes: number;
        oldest: number | null;
      }[]
    >(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END) AS unread,
              SUM(CASE WHEN is_starred = 1 THEN 1 ELSE 0 END) AS starred,
              COALESCE(SUM(LENGTH(title) + LENGTH(summary) + LENGTH(content)
                + LENGTH(content_html) + LENGTH(full_content) + LENGTH(full_content_html)), 0) AS bytes,
              MIN(published_at) AS oldest
         FROM articles`,
    ),
    db.select<{ total: number }[]>("SELECT COUNT(*) AS total FROM notes"),
    db.select<{ total: number }[]>("SELECT COUNT(*) AS total FROM clippings"),
    db.select<{ total: number }[]>("SELECT COUNT(*) AS total FROM topics WHERE is_manual = 1"),
  ]);
  const row = articles[0];
  return {
    articleCount: Number(row?.total ?? 0),
    unreadCount: Number(row?.unread ?? 0),
    starredCount: Number(row?.starred ?? 0),
    noteCount: Number(notes[0]?.total ?? 0),
    clippingCount: Number(clippings[0]?.total ?? 0),
    manualTopicCount: Number(topics[0]?.total ?? 0),
    contentBytes: Number(row?.bytes ?? 0),
    oldestPublishedAt: Number(row?.oldest ?? 0),
  };
}

export async function countCleanableArticles(retentionDays: number): Promise<number> {
  const db = await getDb();
  const { where, params } = disposableFilter(retentionDays);
  const rows = await db.select<{ total: number }[]>(
    `SELECT COUNT(*) AS total FROM articles WHERE ${where}`,
    params,
  );
  return Number(rows[0]?.total ?? 0);
}

/** Delete disposable articles and return how many were removed. */
export async function cleanupArticles(retentionDays: number): Promise<number> {
  const db = await getDb();
  const removable = await countCleanableArticles(retentionDays);
  if (removable === 0) return 0;
  const { where, params } = disposableFilter(retentionDays);
  await db.execute(`DELETE FROM articles WHERE ${where}`, params);
  await db.execute("DELETE FROM topic_articles WHERE article_id NOT IN (SELECT id FROM articles)");
  await db.execute("DELETE FROM notes WHERE article_id NOT IN (SELECT id FROM articles)");
  return removable;
}
