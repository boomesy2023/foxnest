import { getDb } from "../../lib/db";

/** One-shot aggregates for the data dashboard. All counts come from SQLite so
 * they stay accurate even when the in-memory article list is capped. */
export interface DashboardStats {
  feedCount: number;
  articleCount: number;
  unreadCount: number;
  starredCount: number;
  noteCount: number;
  clippingCount: number;
  /** Articles carrying a playable podcast enclosure. */
  podcastCount: number;
  /** Articles with a cached full-text fetch. */
  fullTextCount: number;
  contentBytes: number;
  oldestPublishedAt: number;
  newestPublishedAt: number;
}

export async function loadDashboardStats(): Promise<DashboardStats> {
  const db = await getDb();
  const [articleRows, feedRows, noteRows, clippingRows] = await Promise.all([
    db.select<
      {
        total: number;
        unread: number;
        starred: number;
        podcasts: number;
        full_text: number;
        bytes: number;
        oldest: number | null;
        newest: number | null;
      }[]
    >(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END) AS unread,
              SUM(CASE WHEN is_starred = 1 THEN 1 ELSE 0 END) AS starred,
              SUM(CASE WHEN audio_url <> '' THEN 1 ELSE 0 END) AS podcasts,
              SUM(CASE WHEN full_content <> '' THEN 1 ELSE 0 END) AS full_text,
              COALESCE(SUM(LENGTH(title) + LENGTH(summary) + LENGTH(content)
                + LENGTH(full_content)), 0) AS bytes,
              MIN(published_at) AS oldest,
              MAX(published_at) AS newest
         FROM articles`,
    ),
    db.select<{ total: number }[]>("SELECT COUNT(*) AS total FROM feeds"),
    db.select<{ total: number }[]>("SELECT COUNT(*) AS total FROM clippings WHERE kind = 'note'"),
    db.select<{ total: number }[]>("SELECT COUNT(*) AS total FROM clippings WHERE kind <> 'note'"),
  ]);
  const row = articleRows[0];
  return {
    feedCount: Number(feedRows[0]?.total ?? 0),
    noteCount: Number(noteRows[0]?.total ?? 0),
    clippingCount: Number(clippingRows[0]?.total ?? 0),
    articleCount: Number(row?.total ?? 0),
    unreadCount: Number(row?.unread ?? 0),
    starredCount: Number(row?.starred ?? 0),
    podcastCount: Number(row?.podcasts ?? 0),
    fullTextCount: Number(row?.full_text ?? 0),
    contentBytes: Number(row?.bytes ?? 0),
    oldestPublishedAt: Number(row?.oldest ?? 0),
    newestPublishedAt: Number(row?.newest ?? 0),
  };
}

/** Lightweight rows for reading-habit aggregation (no article bodies). */
export interface ReviewArticle {
  publishedAt: number;
  feedId: string;
  feedTitle: string;
  isRead: number;
}

export async function loadReviewArticles(): Promise<ReviewArticle[]> {
  const db = await getDb();
  return db.select<ReviewArticle[]>(
    `SELECT a.published_at AS publishedAt, a.feed_id AS feedId,
            COALESCE(f.title, '') AS feedTitle, a.is_read AS isRead
       FROM articles a LEFT JOIN feeds f ON f.id = a.feed_id`,
  );
}
