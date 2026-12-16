import { describe, expect, it } from "vitest";
import { parseRecommendedFeeds } from "./recommendedFeeds";

const valid = {
  title: "一条有效源",
  url: "https://example.com/feed.xml",
  category: "科技",
  description: "说明",
};

describe("parseRecommendedFeeds", () => {
  it("accepts a valid list and trims string fields", () => {
    const result = parseRecommendedFeeds([
      { ...valid, title: "  一条有效源  ", url: "  https://example.com/feed.xml  ", description: "  说明  " },
    ]);
    expect(result).toEqual([valid]);
  });

  it("rejects non-array, empty and oversized lists", () => {
    expect(parseRecommendedFeeds(null)).toBeNull();
    expect(parseRecommendedFeeds({})).toBeNull();
    expect(parseRecommendedFeeds([])).toBeNull();
    expect(parseRecommendedFeeds(Array.from({ length: 501 }, () => valid))).toBeNull();
  });

  it("rejects entries with missing or blank title", () => {
    expect(parseRecommendedFeeds([{ ...valid, title: "" }])).toBeNull();
    expect(parseRecommendedFeeds([{ ...valid, title: "   " }])).toBeNull();
  });

  it("rejects non-string description", () => {
    expect(parseRecommendedFeeds([{ ...valid, description: 123 }])).toBeNull();
  });

  it("rejects invalid or non-http URLs", () => {
    expect(parseRecommendedFeeds([{ ...valid, url: "not-a-url" }])).toBeNull();
    expect(parseRecommendedFeeds([{ ...valid, url: "ftp://example.com/feed" }])).toBeNull();
    expect(parseRecommendedFeeds([{ ...valid, url: "javascript:alert(1)" }])).toBeNull();
  });

  it("rejects categories outside the allowlist", () => {
    expect(parseRecommendedFeeds([{ ...valid, category: "娱乐" }])).toBeNull();
  });

  it("accepts all six allowed categories", () => {
    const categories = ["科技", "开发", "设计", "科学", "新闻", "播客"];
    const list = categories.map((category, index) => ({
      ...valid,
      category,
      url: `https://example.com/feed-${index}.xml`,
    }));
    expect(parseRecommendedFeeds(list)).toHaveLength(6);
  });

  it("rejects the whole list if any single entry is bad", () => {
    expect(parseRecommendedFeeds([valid, { ...valid, category: "坏分类" }])).toBeNull();
  });
});
