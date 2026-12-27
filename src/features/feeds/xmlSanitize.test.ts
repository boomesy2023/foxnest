import { describe, expect, it } from "vitest";
import { lenientRssFallback, sanitizeFeedXml } from "./xmlSanitize";
import { parseRssXml } from "./rssService";

describe("sanitizeFeedXml", () => {
  it("closes a dangling CDATA section before the parent element ends", () => {
    const broken = `<?xml version="1.0" encoding="UTF-8"?>
<rss><channel><title>示例</title>
<item><title>测试</title><description><![CDATA[<p>设置</p></description></item>
</channel></rss>`;
    const clean = sanitizeFeedXml(broken);
    expect(new DOMParser().parseFromString(clean, "text/xml").getElementsByTagName("parsererror")).toHaveLength(0);
  });

  it("drops nested CDATA markers while preserving their text", () => {
    const broken = `<rss><channel><title>A</title><item><title>T</title>
<description><![CDATA[开头 <![CDATA[<p>正文</p>]]></description></item></channel></rss>`;
    const clean = sanitizeFeedXml(broken);
    expect(new DOMParser().parseFromString(clean, "text/xml").getElementsByTagName("parsererror")).toHaveLength(0);
    expect(clean).toContain("<p>正文</p>");
  });

  it("escapes stray ]]> inside CDATA and bare ampersands outside CDATA", () => {
    const broken = `<rss><channel><title>A & B</title><item><title>T</title>
<description><![CDATA[代码 ]]> 后续 ]]></description></item></channel></rss>`;
    const clean = sanitizeFeedXml(broken);
    expect(new DOMParser().parseFromString(clean, "text/xml").getElementsByTagName("parsererror")).toHaveLength(0);
    expect(clean).toContain("A &amp; B");
  });

  it("does not corrupt well-formed CDATA entities", () => {
    const valid = `<rss><channel><title>A &amp; B</title><item><title>T</title><description><![CDATA[<p>A & B</p>]]></description></item></channel></rss>`;
    expect(sanitizeFeedXml(valid)).toBe(valid);
  });

  it("strips XML 1.0 control characters", () => {
    expect(sanitizeFeedXml("<rss>\u0001</rss>")).toBe("<rss></rss>");
  });
});

describe("lenientRssFallback", () => {
  it("salvages items from badly broken XML", () => {
    const broken = `<rss><channel><title>源</title><item><title>一</title><link>https://a.example</link><description><![CDATA[未闭合</item></channel></rss>`;
    const rebuilt = lenientRssFallback(broken);
    expect(rebuilt).not.toBeNull();
    expect(new DOMParser().parseFromString(rebuilt!, "text/xml").getElementsByTagName("parsererror")).toHaveLength(0);
  });
});

describe("parseRssXml with malformed CDATA", () => {
  it("parses a feed with an unclosed CDATA section", async () => {
    const broken = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>示例源</title>
<item>
  <title>设置说明</title>
  <link>https://example.com/post</link>
  <description><![CDATA[<p>设置</p></description>
</item></channel></rss>`;
    const parsed = await parseRssXml(broken);
    expect(parsed.title).toBe("示例源");
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].title).toBe("设置说明");
    expect(parsed.items[0].content).toBe("设置");
  });
});
