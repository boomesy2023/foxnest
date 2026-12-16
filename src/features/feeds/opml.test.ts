import { describe, expect, it } from "vitest";
import { parseOpml } from "./opml";

describe("parseOpml", () => {
  it("parses a flat OPML with title and xmlUrl", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <opml version="2.0"><head><title>Feeds</title></head><body>
        <outline type="rss" text="源A" title="源A标题" xmlUrl="https://a.example.com/rss" />
        <outline type="rss" text="源B" xmlUrl="https://b.example.com/atom" />
      </body></opml>`;
    expect(parseOpml(xml)).toEqual([
      { title: "源A标题", url: "https://a.example.com/rss", folder: null },
      { title: "源B", url: "https://b.example.com/atom", folder: null },
    ]);
  });

  it("uses text as title fallback when title is missing", () => {
    const xml = `<opml><body><outline text="仅text" xmlUrl="http://x.example.com/feed" /></body></opml>`;
    expect(parseOpml(xml)).toEqual([
      { title: "仅text", url: "http://x.example.com/feed", folder: null },
    ]);
  });

  it("maps folder nodes onto nested feeds", () => {
    const xml = `<opml><body>
      <outline text="科技" title="科技">
        <outline text="少数派" xmlUrl="https://sspai.com/feed" />
        <outline text="机器之心" xmlUrl="https://jiqizhixin.com/rss" />
      </outline>
      <outline text="无分组" xmlUrl="https://plain.example.com/feed" />
    </body></opml>`;
    expect(parseOpml(xml)).toEqual([
      { title: "少数派", url: "https://sspai.com/feed", folder: "科技" },
      { title: "机器之心", url: "https://jiqizhixin.com/rss", folder: "科技" },
      { title: "无分组", url: "https://plain.example.com/feed", folder: null },
    ]);
  });

  it("accepts case-variant attributes", () => {
    const xml = `<opml><body><outline XMLURL="https://case.example.com/feed" TITLE="大写属性" /></body></opml>`;
    expect(parseOpml(xml)).toEqual([
      { title: "大写属性", url: "https://case.example.com/feed", folder: null },
    ]);
  });

  it("filters out non-http(s) feed URLs", () => {
    const xml = `<opml><body>
      <outline text="ftp" xmlUrl="ftp://example.com/feed" />
      <outline text="有效" xmlUrl="https://example.com/feed" />
      <outline text="脚本" xmlUrl="javascript:alert(1)" />
    </body></opml>`;
    expect(parseOpml(xml)).toEqual([
      { title: "有效", url: "https://example.com/feed", folder: null },
    ]);
  });

  it("throws on malformed XML and missing body", () => {
    expect(() => parseOpml("<opml><body><outline></opml>")).toThrow(/OPML 解析失败/);
    expect(() => parseOpml("<opml><head><title>x</title></head></opml>")).toThrow(/缺少 body/);
  });
});
