import { describe, expect, it } from "vitest";
import { libraryToMarkdown, type LibraryArchive } from "./libraryExport";

const FIXED_NOW = new Date(2026, 0, 2).getTime();

const sample: LibraryArchive = {
  articles: [
    {
      feedTitle: "测试源",
      title: "第一篇文章",
      link: "https://example.com/1",
      author: "作者甲",
      publishedAt: new Date(2025, 4, 3).getTime(),
      isRead: 1,
      isStarred: 0,
      summary: "摘要",
      body: "正文内容，第二行。",
    },
  ],
  notes: [
    {
      articleTitle: "第一篇文章",
      feedTitle: "测试源",
      quote: "划选的一句\n第二句",
      createdAt: new Date(2025, 4, 4).getTime(),
    },
  ],
  clippings: [
    {
      kind: "link",
      title: "网页剪藏",
      url: "https://example.com/c",
      summary: "剪藏摘要",
      tags: "[\"标签\"]",
      source: "share",
      createdAt: new Date(2025, 5, 1).getTime(),
    },
  ],
};

describe("libraryToMarkdown", () => {
  it("includes header, title, counts and export time", () => {
    const md = libraryToMarkdown(sample, FIXED_NOW);
    expect(md).toContain("# Foxnest 阅读归档");
    expect(md).toContain("文章 1 篇 · 笔记 1 条 · 剪藏 1 条");
  });

  it("renders article metadata, link and body", () => {
    const md = libraryToMarkdown(sample, FIXED_NOW);
    expect(md).toContain("### 第一篇文章");
    expect(md).toContain("订阅源：测试源");
    expect(md).toContain("作者：作者甲");
    expect(md).toContain("已读");
    expect(md).toContain("原文：https://example.com/1");
    expect(md).toContain("正文内容，第二行。");
    expect(md).toContain("发布：2025-05-03");
  });

  it("renders notes as blockquotes with each line prefixed", () => {
    const md = libraryToMarkdown(sample, FIXED_NOW);
    expect(md).toContain("## 笔记");
    expect(md).toContain("> 划选的一句");
    expect(md).toContain("> 第二句");
  });

  it("renders clipping fields", () => {
    const md = libraryToMarkdown(sample, FIXED_NOW);
    expect(md).toContain("## 剪藏");
    expect(md).toContain("### 网页剪藏");
    expect(md).toContain("类型：link");
    expect(md).toContain("链接：https://example.com/c");
    expect(md).toContain("标签：[\"标签\"]");
  });

  it("handles empty sections gracefully", () => {
    const md = libraryToMarkdown({ articles: [], notes: [], clippings: [] }, FIXED_NOW);
    expect(md).toContain("文章 0 篇 · 笔记 0 条 · 剪藏 0 条");
    expect(md).toContain("（无）");
  });

  it("escapes leading hashes in titles so markdown headings stay stable", () => {
    const md = libraryToMarkdown(
      {
        ...sample,
        articles: [{ ...sample.articles[0], title: "# 标题" }],
      },
      FIXED_NOW,
    );
    expect(md).toContain("### \\# 标题");
  });
});
