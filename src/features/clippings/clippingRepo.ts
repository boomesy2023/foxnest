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
       (id, kind, title, url, summary, media_path, mime_type, tags, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      clipping.createdAt,
    ],
  );
}

export async function deleteClipping(id: string): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM clippings WHERE id = ?", [id]);
}
