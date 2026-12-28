import { getDb, isTauri } from "../../lib/db";
import { saveTextFile } from "../../lib/saveTextFile";
import { setSetting } from "./settingsRepo";
import { t } from "../../i18n";

const BACKUP_FORMAT = "foxnest-backup";
const BACKUP_VERSION = 1;
const BACKUP_FILTERS = [{ name: "JSON", extensions: ["json"] }];

type Row = Record<string, unknown>;

export interface BackupPayload {
  format: string;
  version: number;
  exportedAt: number;
  feeds: Row[];
  articles: Row[];
  notes: Row[];
  clippings: Row[];
  settings: Row;
}

export interface RestoreSummary {
  feeds: number;
  articles: number;
  notes: number;
  clippings: number;
}

/**
 * Full data export as JSON. Credentials (feed tokens, translation API key)
 * live outside SQLite and are deliberately excluded.
 */
export async function exportBackupJson(): Promise<string> {
  const db = await getDb();
  const [feeds, articles, notes, clippings, settingRows] = await Promise.all([
    db.select<unknown[]>(
      `SELECT id, title, url, kind, folder, api_base, last_fetched_at, last_error,
              collapsed_in_list, created_at, updated_at, deleted_at
         FROM feeds`,
    ),
    db.select<unknown[]>("SELECT * FROM articles"),
    db.select<unknown[]>("SELECT * FROM notes"),
    db.select<unknown[]>("SELECT * FROM clippings"),
    // Raw rows, so playback progress and other internal keys travel too.
    db.select<{ key: string; value: string }[]>("SELECT key, value FROM settings"),
  ]);

  const settings = Object.fromEntries(settingRows.map((row) => [row.key, row.value]));

  return JSON.stringify(
    {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: Date.now(),
      feeds,
      articles,
      notes,
      clippings,
      settings,
    },
    null,
    2,
  );
}

/** Desktop uses the native save dialog; the browser downloads the file. */
export async function saveBackupFile(content: string): Promise<boolean> {
  return saveTextFile({
    defaultName: `foxnest-backup-${new Date().toISOString().slice(0, 10)}.json`,
    content,
    mimeType: "application/json;charset=utf-8",
    filters: BACKUP_FILTERS,
  });
}

export interface BackupFile {
  name: string;
  text: string;
}

/** Ask the user to pick a backup file and return its text; null when cancelled. */
export async function pickBackupFile(): Promise<BackupFile | null> {
  if (isTauri()) {
    const [{ open }, { readTextFile }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/plugin-fs"),
    ]);
    const path = await open({ multiple: false, filters: BACKUP_FILTERS });
    if (typeof path !== "string") return null;
    return { name: path.split(/[\\/]/).pop() || "backup.json", text: await readTextFile(path) };
  }

  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      file
        .text()
        .then((text) => resolve({ name: file.name, text }))
        .catch(() => resolve(null));
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

function asArray(value: unknown): Row[] {
  return Array.isArray(value) ? (value as Row[]) : [];
}

/** Validate an exported backup file and normalize its optional sections. */
export function parseBackup(text: string): BackupPayload {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(t("备份文件不是合法的 JSON"));
  }
  if (!data || typeof data !== "object") throw new Error(t("备份文件格式不正确"));
  const raw = data as Record<string, unknown>;
  if (raw.format !== BACKUP_FORMAT) throw new Error(t("这不是 Foxnest 备份文件"));
  const version = typeof raw.version === "number" ? raw.version : 0;
  if (version < 1 || version > BACKUP_VERSION) throw new Error(t("备份版本不受支持"));
  if (!Array.isArray(raw.feeds) || !Array.isArray(raw.articles)) {
    throw new Error(t("备份文件缺少订阅源或文章数据"));
  }
  return {
    format: BACKUP_FORMAT,
    version,
    exportedAt: typeof raw.exportedAt === "number" ? raw.exportedAt : 0,
    feeds: asArray(raw.feeds),
    articles: asArray(raw.articles),
    notes: asArray(raw.notes),
    clippings: asArray(raw.clippings),
    settings: (raw.settings && typeof raw.settings === "object" ? raw.settings : {}) as Row,
  };
}

function text(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return fallback;
  return String(value);
}

function nullableText(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Merge a backup into the current database: rows sharing an id are updated,
 * everything else is left untouched, so nothing already stored is lost.
 * Credentials and clipping media files are not part of the backup.
 */
export async function restoreBackup(payload: BackupPayload): Promise<RestoreSummary> {
  const db = await getDb();
  const summary: RestoreSummary = { feeds: 0, articles: 0, notes: 0, clippings: 0 };

  for (const feed of payload.feeds) {
    const id = text(feed.id);
    if (!id) continue;
    await db.execute(
      `INSERT INTO feeds (id, title, url, kind, folder, api_base, api_token, last_fetched_at, last_error, collapsed_in_list, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title, url = excluded.url, kind = excluded.kind,
         folder = excluded.folder, api_base = excluded.api_base,
         last_fetched_at = excluded.last_fetched_at, last_error = excluded.last_error,
         collapsed_in_list = excluded.collapsed_in_list, created_at = excluded.created_at,
         updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`,
      [
        id,
        text(feed.title),
        text(feed.url),
        text(feed.kind, "rss"),
        nullableText(feed.folder),
        nullableText(feed.api_base),
        feed.last_fetched_at === null || feed.last_fetched_at === undefined ? null : num(feed.last_fetched_at),
        nullableText(feed.last_error),
        num(feed.collapsed_in_list) ? 1 : 0,
        num(feed.created_at, Date.now()),
        num(feed.updated_at, num(feed.created_at, Date.now())),
        num(feed.deleted_at),
      ],
    );
    summary.feeds += 1;
  }

  const feedIds = new Set(
    (await db.select<{ id: string }[]>("SELECT id FROM feeds")).map((row) => row.id),
  );
  for (const article of payload.articles) {
    const id = text(article.id);
    const feedId = text(article.feed_id);
    if (!id || !feedIds.has(feedId)) continue;
    try {
      await db.execute(
        `INSERT INTO articles
           (id, feed_id, title, link, author, summary, content, published_at, fetched_at, is_read, is_starred, fingerprint, entities, content_html, full_content, full_content_fetched_at, full_content_html, audio_url, audio_duration_secs, audio_mime, audio_size, reading_progress, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           feed_id = excluded.feed_id, title = excluded.title, link = excluded.link,
           author = excluded.author, summary = excluded.summary, content = excluded.content,
           published_at = excluded.published_at, fetched_at = excluded.fetched_at,
           is_read = excluded.is_read, is_starred = excluded.is_starred,
           fingerprint = excluded.fingerprint, entities = excluded.entities,
           content_html = excluded.content_html, full_content = excluded.full_content,
           full_content_fetched_at = excluded.full_content_fetched_at,
           full_content_html = excluded.full_content_html, audio_url = excluded.audio_url,
           audio_duration_secs = excluded.audio_duration_secs, audio_mime = excluded.audio_mime,
           audio_size = excluded.audio_size, reading_progress = excluded.reading_progress,
           updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`,
        [
          id,
          feedId,
          text(article.title),
          nullableText(article.link),
          nullableText(article.author),
          text(article.summary),
          text(article.content),
          num(article.published_at),
          num(article.fetched_at),
          num(article.is_read) ? 1 : 0,
          num(article.is_starred) ? 1 : 0,
          text(article.fingerprint),
          text(article.entities, "[]"),
          text(article.content_html),
          text(article.full_content),
          num(article.full_content_fetched_at),
          text(article.full_content_html),
          text(article.audio_url),
          num(article.audio_duration_secs),
          text(article.audio_mime),
          num(article.audio_size),
          num(article.reading_progress),
          num(article.updated_at, num(article.fetched_at, Date.now())),
          num(article.deleted_at),
        ],
      );
      summary.articles += 1;
    } catch {
      // Another row already owns this fingerprint; keep what is stored.
    }
  }

  const articleIds = new Set(
    (await db.select<{ id: string }[]>("SELECT id FROM articles")).map((row) => row.id),
  );
  // Old backups store notes in the retired `notes` table. Fold them into
  // clippings as kind='note' so the app has a single source of truth.
  for (const note of payload.notes) {
    const id = text(note.id);
    const articleId = text(note.article_id);
    if (!id || !articleIds.has(articleId)) continue;
    const articleTitle = text(
      (await db.select<{ title: string }[]>("SELECT title FROM articles WHERE id = ?", [articleId]))[0]?.title,
    );
    await db.execute(
      `INSERT INTO clippings
         (id, kind, title, summary, source, article_id, created_at)
       VALUES (?, 'note', ?, ?, 'note', ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title, summary = excluded.summary,
         source = 'note', article_id = excluded.article_id, created_at = excluded.created_at`,
      [id, articleTitle, text(note.quote), articleId, num(note.created_at)],
    );
    summary.notes += 1;
  }

  for (const clipping of payload.clippings) {
    const id = text(clipping.id);
    if (!id) continue;
    await db.execute(
      `INSERT INTO clippings (id, kind, title, url, summary, media_path, mime_type, tags, source, article_id, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         kind = excluded.kind, title = excluded.title, url = excluded.url,
         summary = excluded.summary, media_path = excluded.media_path,
         mime_type = excluded.mime_type, tags = excluded.tags, source = excluded.source,
         article_id = excluded.article_id, created_at = excluded.created_at,
         updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`,
      [
        id,
        text(clipping.kind, "link"),
        text(clipping.title),
        text(clipping.url),
        text(clipping.summary),
        text(clipping.media_path),
        text(clipping.mime_type),
        text(clipping.tags, "[]"),
        text(clipping.source, "manual"),
        text(clipping.article_id),
        num(clipping.created_at),
        num(clipping.updated_at, num(clipping.created_at, Date.now())),
        num(clipping.deleted_at),
      ],
    );
    summary.clippings += 1;
  }

  for (const [key, value] of Object.entries(payload.settings)) {
    if (value === null || value === undefined || typeof value === "object") continue;
    await setSetting(key, String(value));
  }

  return summary;
}
