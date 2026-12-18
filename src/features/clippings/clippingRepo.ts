import { getDb } from "../../lib/db";
import type { Clipping } from "../../types";

interface ClippingRow {
  id: string;
  kind: string;
  title: string;
  url: string;
  summary: string;
  media_path: string;
  mime_type: string;
  tags: string;
  source: string;
  article_id: string;
  created_at: number;
}

function toClipping(row: ClippingRow): Clipping {
  return {
    id: row.id,
    kind: row.kind as Clipping["kind"],
    title: row.title,
    url: row.url,
    summary: row.summary,
    mediaPath: row.media_path,
    mimeType: row.mime_type,
    tags: row.tags,
    source: row.source,
    articleId: row.article_id ?? "",
    createdAt: row.created_at,
  };
}

export async function listClippings(): Promise<Clipping[]> {
  const db = await getDb();
  const rows = await db.select<ClippingRow[]>(
    "SELECT * FROM clippings ORDER BY created_at DESC",
  );
  return rows.map(toClipping);
}

export async function insertClipping(clipping: Clipping): Promise<void> {
  const db = await getDb();
  await db.execute(
    `INSERT INTO clippings
       (id, kind, title, url, summary, media_path, mime_type, tags, source, article_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      clipping.id,
      clipping.kind,
      clipping.title,
      clipping.url,
      clipping.summary,
      clipping.mediaPath,
      clipping.mimeType,
      clipping.tags,
      clipping.source,
      clipping.articleId ?? "",
      clipping.createdAt,
    ],
  );
}

export async function updateClippingFields(
  id: string,
  patch: { title?: string; url?: string; summary?: string },
): Promise<void> {
  const db = await getDb();
  const current = await db.select<ClippingRow[]>("SELECT * FROM clippings WHERE id = ?", [id]);
  if (current.length === 0) return;
  const row = current[0];
  await db.execute(
    "UPDATE clippings SET title = ?, url = ?, summary = ? WHERE id = ?",
    [patch.title ?? row.title, patch.url ?? row.url, patch.summary ?? row.summary, id],
  );
}

export async function deleteClipping(id: string): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM clippings WHERE id = ?", [id]);
}
