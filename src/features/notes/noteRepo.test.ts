import { beforeEach, describe, expect, it, vi } from "vitest";

const { select, execute } = vi.hoisted(() => ({
  select: vi.fn(),
  execute: vi.fn(),
}));

vi.mock("../../lib/db", () => ({
  getDb: vi.fn(async () => ({ select, execute, close: vi.fn() })),
}));

import { insertNote, listNotes, updateNote, deleteNote } from "./noteRepo";

beforeEach(() => {
  select.mockReset();
  execute.mockReset();
});

describe("noteRepo over clippings", () => {
  it("lists notes from kind='note' clippings with article metadata", async () => {
    select.mockResolvedValueOnce([
      {
        id: "c_1",
        article_id: "a_1",
        quote: "划选内容",
        created_at: 1000,
        article_title: "文章标题",
        feed_title: "订阅源",
        article_published_at: 900,
      },
    ]);
    const notes = await listNotes();
    expect(notes).toEqual([
      {
        id: "c_1",
        articleId: "a_1",
        quote: "划选内容",
        createdAt: 1000,
        articleTitle: "文章标题",
        feedTitle: "订阅源",
        articlePublishedAt: 900,
      },
    ]);
    const sql = String(select.mock.calls[0][0]);
    expect(sql).toContain("c.kind = 'note'");
    expect(sql).toContain("clippings c");
  });

  it("inserts a note as a kind='note' clipping carrying the article id", async () => {
    execute.mockResolvedValueOnce(undefined);
    await insertNote({ id: "c_2", articleId: "a_2", quote: "新笔记", createdAt: 2000 });
    expect(execute).toHaveBeenCalledTimes(1);
    const [sql, params] = execute.mock.calls[0];
    expect(sql).toContain("INSERT INTO clippings");
    expect(sql).toContain("'note'");
    expect(params).toEqual(["c_2", "新笔记", "a_2", 2000]);
  });

  it("updates and deletes only note clippings", async () => {
    execute.mockResolvedValue(undefined);
    await updateNote("c_3", "改过的笔记");
    expect(String(execute.mock.calls[0][0])).toContain("kind = 'note'");
    expect(execute.mock.calls[0][1]).toEqual(["改过的笔记", "c_3"]);

    await deleteNote("c_3");
    expect(String(execute.mock.calls[1][0])).toContain("kind = 'note'");
  });
});
