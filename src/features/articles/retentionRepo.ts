import { getDb } from "../../lib/db";

const DAY_MS = 86_400_000;

/**
 * Articles considered disposable: read, unstarred and note-free.
 */
const DISPOSABLE = `
  is_read = 1
  AND is_starred = 0
  AND id NOT IN (SELECT article_id FROM clippings WHERE kind = 'note' AND article_id <> '')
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
  /** Rough size of stored article text in bytes (UTF-16 estimate). */
  contentBytes: number;
  oldestPublishedAt: number;
}

export async function getStorageStats(): Promise<StorageStats> {
  const db = await getDb();
  const [articles, notes, clippings] = await Promise.all([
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
    db.select<{ total: number }[]>("SELECT COUNT(*) AS total FROM clippings WHERE kind = 'note'"),
    db.select<{ total: number }[]>("SELECT COUNT(*) AS total FROM clippings WHERE kind <> 'note'"),
  ]);
  const row = articles[0];
  return {
    articleCount: Number(row?.total ?? 0),
    unreadCount: Number(row?.unread ?? 0),
    starredCount: Number(row?.starred ?? 0),
    noteCount: Number(notes[0]?.total ?? 0),
    clippingCount: Number(clippings[0]?.total ?? 0),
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
  await db.execute("DELETE FROM notes WHERE article_id NOT IN (SELECT id FROM articles)");
  // Note clippings keep text even if the article link dies, so clear the dead
  // link rather than deleting the clipping (open-original then just hides itself).
  await db.execute(
    "UPDATE clippings SET article_id = '' WHERE kind = 'note' AND article_id <> '' AND article_id NOT IN (SELECT id FROM articles)",
  );
  return removable;
}
