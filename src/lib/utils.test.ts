import { describe, expect, it } from "vitest";
import { formatArticleHtml, safeJsonArray, stripHtml, truncate } from "./utils";

describe("stripHtml", () => {
  it("returns empty for empty input", () => {
    expect(stripHtml("")).toBe("");
  });

  it("extracts text and collapses whitespace", () => {
    expect(stripHtml("<p>hello   <b>world</b></p>")).toBe("hello world");
  });
});

describe("truncate", () => {
  it("leaves short text unchanged", () => {
    expect(truncate("abc", 5)).toBe("abc");
  });

  it("appends an ellipsis when over the limit", () => {
    expect(truncate("abcdef", 3)).toBe("abc…");
  });
});

describe("safeJsonArray", () => {
  it("parses a JSON array of strings", () => {
    expect(safeJsonArray('["a","b"]')).toEqual(["a", "b"]);
  });

  it("filters out non-string entries", () => {
    expect(safeJsonArray('["a",1,null,true,"b"]')).toEqual(["a", "b"]);
  });

  it("returns empty for invalid JSON or non-array values", () => {
    expect(safeJsonArray("not json")).toEqual([]);
    expect(safeJsonArray('{"a":1}')).toEqual([]);
  });
});

describe("formatArticleHtml", () => {
  it("marks byline paragraphs", () => {
    const html = "<p>作者：张三</p><p>正文内容。</p>";
    const out = formatArticleHtml(html);
    expect(out).toContain("article-byline");
    expect(out).toContain("张三");
  });

  it("does not touch normal paragraphs", () => {
    const html = "<p>今天天气不错。</p>";
    const out = formatArticleHtml(html);
    expect(out).not.toContain("article-byline");
  });

  it("normalizes spacing before Chinese punctuation", () => {
    const out = formatArticleHtml("<p>你好 ， 世界 。</p>");
    expect(out).toContain("你好， 世界。");
  });
});
