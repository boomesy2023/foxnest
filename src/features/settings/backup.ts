import { getDb, isTauri } from "../../lib/db";
import { loadSettings, setSetting } from "./settingsRepo";

const BACKUP_FORMAT = "foxnest-backup";
const BACKUP_VERSION = 1;
const BACKUP_FILTERS = [{ name: "JSON", extensions: ["json"] }];

interface TopicLinkRow {
  topic_id: string;
  article_id: string;
}

type Row = Record<string, unknown>;

export interface BackupPayload {
  format: string;
  version: number;
  exportedAt: number;
  feeds: Row[];
  articles: Row[];
  notes: Row[];
  clippings: Row[];
  manualTopics: (Row & { articleIds: string[] })[];
  settings: Row;
}

export interface RestoreSummary {
  feeds: number;
  articles: number;
  notes: number;
  clippings: number;
  topics: number;
}

/**
 * Full data export as JSON. Credentials (feed tokens, translation API key)
 * live outside SQLite and are deliberately excluded.
 */
export async function exportBackupJson(): Promise<string> {
  const db = await getDb();
  const [feeds, articles, notes, clippings, topics, links, settings] = await Promise.all([
    db.select<unknown[]>(
      `SELECT id, title, url, kind, folder, api_base, last_fetched_at, last_error,
              collapsed_in_list, created_at
         FROM feeds`,
    ),
    db.select<unknown[]>("SELECT * FROM articles"),
    db.select<unknown[]>("SELECT * FROM notes"),
    db.select<unknown[]>("SELECT * FROM clippings"),
    db.select<Record<string, unknown>[]>("SELECT * FROM topics WHERE is_manual = 1"),
    db.select<TopicLinkRow[]>("SELECT topic_id, article_id FROM topic_articles"),
    loadSettings(),
  ]);

  const linksByTopic = new Map<string, string[]>();
  for (const link of links) {
    linksByTopic.set(link.topic_id, [...(linksByTopic.get(link.topic_id) ?? []), link.article_id]);
  }
  const manualTopics = topics.map((topic) => ({
    ...topic,
    articleIds: linksByTopic.get(String(topic.id)) ?? [],
  }));

  return JSON.stringify(
    {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: Date.now(),
      feeds,
      articles,
      notes,
      clippings,
      manualTopics,
      settings,
    },
    null,
    2,
  );
}

/** Desktop uses the native save dialog; the browser downloads the file. */
export async function saveBackupFile(content: string): Promise<boolean> {
  const defaultName = `foxnest-backup-${new Date().toISOString().slice(0, 10)}.json`;
  if (isTauri()) {
    const [{ save }, { writeTextFile }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/plugin-fs"),
    ]);
    const path = await save({ defaultPath: defaultName, filters: BACKUP_FILTERS });
    if (!path) return false;
    await writeTextFile(path, content);
    return true;
  }

  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = defaultName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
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
    throw new Error("备份文件不是合法的 JSON");
  }
  if (!data || typeof data !== "object") throw new Error("备份文件格式不正确");
  const raw = data as Record<string, unknown>;
  if (raw.format !== BACKUP_FORMAT) throw new Error("这不是 Foxnest 备份文件");
  const version = typeof raw.version === "number" ? raw.version : 0;
  if (version < 1 || version > BACKUP_VERSION) throw new Error("备份版本不受支持");
  if (!Array.isArray(raw.feeds) || !Array.isArray(raw.articles)) {
    throw new Error("备份文件缺少订阅源或文章数据");
  }
  return {
    format: BACKUP_FORMAT,
    version,
    exportedAt: typeof raw.exportedAt === "number" ? raw.exportedAt : 0,
    feeds: asArray(raw.feeds),
    articles: asArray(raw.articles),
    notes: asArray(raw.notes),
    clippings: asArray(raw.clippings),
    manualTopics: asArray(raw.manualTopics).map((topic) => ({
      ...topic,
      articleIds: asArray(topic.articleIds).map((id) => String(id)),
    })),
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
  const summary: RestoreSummary = { feeds: 0, articles: 0, notes: 0, clippings: 0, topics: 0 };

  for (const feed of payload.feeds) {
    const id = text(feed.id);
    if (!id) continue;
    await db.execute(
      `INSERT INTO feeds (id, title, url, kind, folder, api_base, api_token, last_fetched_at, last_error, collapsed_in_list, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title, url = excluded.url, kind = excluded.kind,
         folder = excluded.folder, api_base = excluded.api_base,
         last_fetched_at = excluded.last_fetched_at, last_error = excluded.last_error,
         collapsed_in_list = excluded.collapsed_in_list, created_at = excluded.created_at`,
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
           (id, feed_id, title, link, author, summary, content, published_at, fetched_at, is_read, is_starred, fingerprint, entities, content_html, full_content, full_content_fetched_at, full_content_html, audio_url, audio_duration_secs, audio_mime, audio_size)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
           audio_size = excluded.audio_size`,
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
  for (const note of payload.notes) {
    const id = text(note.id);
    const articleId = text(note.article_id);
    if (!id || !articleIds.has(articleId)) continue;
    await db.execute(
      `INSERT INTO notes (id, article_id, quote, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         article_id = excluded.article_id, quote = excluded.quote, created_at = excluded.created_at`,
      [id, articleId, text(note.quote), num(note.created_at)],
    );
    summary.notes += 1;
  }

  for (const clipping of payload.clippings) {
    const id = text(clipping.id);
    if (!id) continue;
    await db.execute(
      `INSERT INTO clippings (id, kind, title, url, summary, media_path, mime_type, tags, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         kind = excluded.kind, title = excluded.title, url = excluded.url,
         summary = excluded.summary, media_path = excluded.media_path,
         mime_type = excluded.mime_type, tags = excluded.tags, source = excluded.source,
         created_at = excluded.created_at`,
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
        num(clipping.created_at),
      ],
    );
    summary.clippings += 1;
  }

  for (const topic of payload.manualTopics) {
    const id = text(topic.id);
    if (!id) continue;
    await db.execute(
      `INSERT INTO topics (id, label, representative_title, created_at, updated_at, is_manual)
       VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT(id) DO UPDATE SET
         label = excluded.label, representative_title = excluded.representative_title,
         created_at = excluded.created_at, updated_at = excluded.updated_at, is_manual = 1`,
      [
        id,
        text(topic.label),
        text(topic.representative_title),
        num(topic.created_at),
        num(topic.updated_at),
      ],
    );
    for (const articleId of topic.articleIds) {
      if (!articleIds.has(articleId)) continue;
      await db.execute(
        "INSERT OR IGNORE INTO topic_articles (topic_id, article_id, added_at) VALUES (?, ?, ?)",
        [id, articleId, num(topic.updated_at)],
      );
    }
    summary.topics += 1;
  }

  for (const [key, value] of Object.entries(payload.settings)) {
    if (value === null || value === undefined || typeof value === "object") continue;
    await setSetting(key, String(value));
  }

  return summary;
}
