// @vitest-environment node
import initSqlJs, { type Database as SqlDatabase } from "sql.js";
import { describe, expect, it } from "vitest";
import { initializeSchema, type AppDatabase } from "./db";

let sqlPromise: ReturnType<typeof initSqlJs> | null = null;

function loadSql() {
  if (!sqlPromise) {
    sqlPromise = initSqlJs();
  }
  return sqlPromise;
}

/** Minimal AppDatabase adapter over a real sql.js database. */
function adapt(database: SqlDatabase): AppDatabase {
  return {
    async select<T>(query: string, params?: unknown[]): Promise<T> {
      const stmt = database.prepare(query);
      try {
        if (params?.length) stmt.bind(params as never);
        const rows: unknown[] = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        return rows as T;
      } finally {
        stmt.free();
      }
    },
    async execute(query: string, params?: unknown[]): Promise<unknown> {
      if (params?.length) {
        const stmt = database.prepare(query);
        try {
          stmt.bind(params as never);
          stmt.step();
        } finally {
          stmt.free();
        }
      } else {
        database.run(query);
      }
      return undefined;
    },
    async close(): Promise<void> {
      database.close();
    },
  };
}

/** Build a pre-0.1.22 schema: clippings has NO article_id column. */
async function oldSchemaDb(): Promise<SqlDatabase> {
  const SQL = await loadSql();
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE feeds (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'rss', folder TEXT, api_base TEXT, api_token TEXT,
      last_fetched_at INTEGER, last_error TEXT,
      collapsed_in_list INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
    );
    CREATE TABLE articles (
      id TEXT PRIMARY KEY, feed_id TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
      title TEXT NOT NULL, link TEXT, author TEXT,
      summary TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '',
      published_at INTEGER NOT NULL, fetched_at INTEGER NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0, is_starred INTEGER NOT NULL DEFAULT 0,
      fingerprint TEXT NOT NULL DEFAULT '', entities TEXT NOT NULL DEFAULT '[]',
      content_html TEXT NOT NULL DEFAULT '', full_content TEXT NOT NULL DEFAULT '',
      full_content_fetched_at INTEGER NOT NULL DEFAULT 0, full_content_html TEXT NOT NULL DEFAULT '',
      audio_url TEXT NOT NULL DEFAULT '', audio_duration_secs INTEGER NOT NULL DEFAULT 0,
      audio_mime TEXT NOT NULL DEFAULT '', audio_size INTEGER NOT NULL DEFAULT 0,
      ai_summary TEXT NOT NULL DEFAULT '', ai_summary_style TEXT NOT NULL DEFAULT '',
      ai_summary_model TEXT NOT NULL DEFAULT '', ai_summary_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE notes (
      id TEXT PRIMARY KEY, article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
      quote TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE clippings (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'link', title TEXT NOT NULL,
      url TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
      media_path TEXT NOT NULL DEFAULT '', mime_type TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]', source TEXT NOT NULL DEFAULT 'manual',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO feeds (id, title, url, created_at) VALUES ('f1', 'Feed', 'https://x', 1000);
    INSERT INTO articles (id, feed_id, title, fingerprint, published_at, fetched_at)
      VALUES ('a1', 'f1', 'Article', 'fp1', 1000, 1000);
    INSERT INTO notes (id, article_id, quote, created_at)
      VALUES ('n1', 'a1', 'a saved quote', 2000);
    INSERT INTO clippings (id, kind, title, summary, created_at)
      VALUES ('c1', 'link', 'A link', 'link summary', 3000);
  `);
  return db;
}

describe("initializeSchema migration", () => {
  it("adds article_id to a legacy clippings table without crashing", async () => {
    const raw = await oldSchemaDb();
    const db = adapt(raw);
    await expect(initializeSchema(db)).resolves.toBeUndefined();

    const cols = await db.select<{ name: string }[]>("PRAGMA table_info(clippings)");
    expect(cols.map((c) => c.name)).toContain("article_id");

    const idx = await db.select<{ name: string }[]>(
      "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_clippings_article'",
    );
    expect(idx).toHaveLength(1);
    raw.close();
  });

  it("migrates legacy notes into kind='note' clippings and preserves data", async () => {
    const raw = await oldSchemaDb();
    const db = adapt(raw);
    await initializeSchema(db);

    const notes = await db.select<{
      id: string;
      kind: string;
      summary: string;
      article_id: string;
      title: string;
      source: string;
    }[]>("SELECT id, kind, summary, article_id, title, source FROM clippings WHERE kind='note'");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      id: "n1",
      kind: "note",
      summary: "a saved quote",
      article_id: "a1",
      title: "Article",
      source: "note",
    });

    const link = await db.select<{ id: string; summary: string }[]>(
      "SELECT id, summary FROM clippings WHERE id='c1'",
    );
    expect(link[0].summary).toBe("link summary");
    raw.close();
  });

  it("is idempotent when run twice", async () => {
    const raw = await oldSchemaDb();
    const db = adapt(raw);
    await initializeSchema(db);
    await expect(initializeSchema(db)).resolves.toBeUndefined();
    const count = await db.select<{ n: number }[]>(
      "SELECT COUNT(*) AS n FROM clippings WHERE kind='note'",
    );
    expect(count[0].n).toBe(1);
    raw.close();
  });

  it("fresh database also initializes cleanly", async () => {
    const SQL = await loadSql();
    const raw = new SQL.Database();
    const db = adapt(raw);
    await expect(initializeSchema(db)).resolves.toBeUndefined();
    const cols = await db.select<{ name: string }[]>("PRAGMA table_info(clippings)");
    expect(cols.map((c) => c.name)).toContain("article_id");
    await db.execute(
      "INSERT INTO feeds (id, title, url, created_at) VALUES ('f1','Feed','https://x',1000)",
    );
    await db.execute(
      "INSERT INTO articles (id, feed_id, title, published_at, fetched_at, fingerprint) VALUES ('a1','f1','A',1000,1000,'fp1')",
    );
    const progress = await db.select<{ reading_progress: number; updated_at: number; deleted_at: number }[]>(
      "SELECT reading_progress, updated_at, deleted_at FROM articles WHERE id='a1'",
    );
    expect(progress[0].reading_progress).toBe(0);
    expect(progress[0].updated_at).toBe(1000);
    expect(progress[0].deleted_at).toBe(0);
    for (const table of ["feeds", "articles", "clippings"]) {
      const cols = await db.select<{ name: string }[]>(`PRAGMA table_info(${table})`);
      expect(cols.map((c) => c.name)).toContain("updated_at");
      expect(cols.map((c) => c.name)).toContain("deleted_at");
    }
    raw.close();
  });
});

/** Build a genuinely old schema where articles/feeds/clippings ALL lack newer columns. */
async function veryOldSchemaDb(): Promise<SqlDatabase> {
  const SQL = await loadSql();
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE feeds (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'rss', folder TEXT, api_base TEXT, api_token TEXT,
      last_fetched_at INTEGER, created_at INTEGER NOT NULL
    );
    CREATE TABLE articles (
      id TEXT PRIMARY KEY, feed_id TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
      title TEXT NOT NULL, link TEXT, author TEXT,
      summary TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '',
      published_at INTEGER NOT NULL, fetched_at INTEGER NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0, is_starred INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE notes (
      id TEXT PRIMARY KEY, article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
      quote TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE clippings (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'link', title TEXT NOT NULL,
      url TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
      media_path TEXT NOT NULL DEFAULT '', mime_type TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]', source TEXT NOT NULL DEFAULT 'manual',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO feeds (id, title, url, created_at) VALUES ('f1','Feed','https://x',1000);
    INSERT INTO articles (id, feed_id, title, published_at, fetched_at)
      VALUES ('a1','f1','Old article',1000,1000);
    INSERT INTO notes (id, article_id, quote, created_at) VALUES ('n1','a1','old quote',2000);
  `);
  return db;
}

describe("initializeSchema very old schema (pre-entities / pre-fingerprint)", () => {
  it("adds all missing columns and migrates without crashing", async () => {
    const raw = await veryOldSchemaDb();
    const db = adapt(raw);
    await expect(initializeSchema(db)).resolves.toBeUndefined();

    const articleCols = await db.select<{ name: string }[]>("PRAGMA table_info(articles)");
    const names = articleCols.map((c) => c.name);
    expect(names).toContain("entities");
    expect(names).toContain("fingerprint");
    expect(names).toContain("content_html");
    expect(names).toContain("reading_progress");

    const feedCols = await db.select<{ name: string }[]>("PRAGMA table_info(feeds)");
    expect(feedCols.map((c) => c.name)).toContain("collapsed_in_list");
    expect(names).toContain("updated_at");
    expect(names).toContain("deleted_at");
    expect(feedCols.map((c) => c.name)).toContain("updated_at");
    expect(feedCols.map((c) => c.name)).toContain("deleted_at");
    const clippingCols = await db.select<{ name: string }[]>("PRAGMA table_info(clippings)");
    expect(clippingCols.map((c) => c.name)).toContain("updated_at");
    expect(clippingCols.map((c) => c.name)).toContain("deleted_at");

    // entityExtractorVersion marker was written after the ALTER.
    const marker = await db.select<{ value: string }[]>(
      "SELECT value FROM settings WHERE key='entityExtractorVersion'",
    );
    expect(marker[0].value).toBe("2");

    // Legacy note still folded into a clipping.
    const notes = await db.select<{ id: string; summary: string }[]>(
      "SELECT id, summary FROM clippings WHERE kind='note'",
    );
    expect(notes).toMatchObject([{ id: "n1", summary: "old quote" }]);
    raw.close();
  });

  it("is idempotent when run twice on a very old schema", async () => {
    const raw = await veryOldSchemaDb();
    const db = adapt(raw);
    await initializeSchema(db);
    await expect(initializeSchema(db)).resolves.toBeUndefined();
    raw.close();
  });

  it("bumps updated_at on row updates without recursion", async () => {
    const raw = await veryOldSchemaDb();
    const db = adapt(raw);
    await initializeSchema(db);
    await db.execute(
      "INSERT INTO articles (id, feed_id, title, published_at, fetched_at, fingerprint) VALUES ('a2','f1','B',1000,1000,'fp2')",
    );
    await db.execute("UPDATE articles SET is_read = 1 WHERE id = 'a2'");
    const rows = await db.select<{ updated_at: number; is_read: number }[]>(
      "SELECT updated_at, is_read FROM articles WHERE id = 'a2'",
    );
    expect(rows[0].is_read).toBe(1);
    expect(rows[0].updated_at).toBeGreaterThan(1000);
    raw.close();
  });
});
