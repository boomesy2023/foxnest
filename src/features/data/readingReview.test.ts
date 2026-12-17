import { describe, expect, it } from "vitest";
import { buildReadingReview } from "./readingReview";
import type { ReviewArticle } from "./dashboardRepo";

const at = (year: number, month: number, day = 1) =>
  new Date(year, month, day).getTime();

function article(
  publishedAt: number,
  feedId = "f1",
  feedTitle = "源一",
  isRead = 0,
): ReviewArticle {
  return { publishedAt, feedId, feedTitle, isRead };
}

describe("buildReadingReview", () => {
  it("returns empty review with no articles", () => {
    const review = buildReadingReview([]);
    expect(review.years).toEqual([]);
    expect(review.peakYear).toBeNull();
    expect(review.topFeeds).toEqual([]);
    expect(review.totalRead).toBe(0);
    expect(review.activeDays).toBe(0);
  });

  it("groups articles by year and fills 12 monthly buckets", () => {
    const review = buildReadingReview([
      article(at(2025, 0)),
      article(at(2025, 0, 12)),
      article(at(2025, 5)),
      article(at(2026, 11)),
    ]);
    expect(review.years.map((y) => y.year)).toEqual([2025, 2026]);
    const y2025 = review.years[0];
    expect(y2025.total).toBe(3);
    expect(y2025.months).toHaveLength(12);
    expect(y2025.months[0]).toBe(2);
    expect(y2025.months[5]).toBe(1);
    expect(y2025.months[11]).toBe(0);
  });

  it("computes read ratio and total read", () => {
    const review = buildReadingReview([
      article(at(2025, 0), "f1", "源一", 1),
      article(at(2025, 1), "f1", "源一", 0),
      article(at(2026, 0), "f2", "源二", 1),
    ]);
    expect(review.totalRead).toBe(2);
    expect(review.years[0].read).toBe(1);
    expect(review.years[0].readRatio).toBeCloseTo(0.5);
    expect(review.years[1].readRatio).toBe(1);
  });

  it("picks the year with the most articles as peak", () => {
    const review = buildReadingReview([
      article(at(2024, 3)),
      article(at(2025, 3)),
      article(at(2025, 4)),
    ]);
    expect(review.peakYear?.year).toBe(2025);
    expect(review.peakYear?.total).toBe(2);
  });

  it("ranks feeds by count and respects topN", () => {
    const review = buildReadingReview(
      [
        article(at(2025, 0), "a", "源A"),
        article(at(2025, 0), "a", "源A"),
        article(at(2025, 0), "b", "源B"),
        article(at(2025, 0), "c", "源C"),
      ],
      2,
    );
    expect(review.topFeeds).toEqual([
      { feedId: "a", title: "源A", count: 2 },
      { feedId: "b", title: "源B", count: 1 },
    ]);
  });

  it("counts distinct active days and ignores invalid timestamps", () => {
    const review = buildReadingReview([
      article(at(2025, 0, 1)),
      article(at(2025, 0, 1)),
      article(at(2025, 0, 2)),
      article(0),
      article(-5),
    ]);
    expect(review.activeDays).toBe(2);
    expect(review.years[0].total).toBe(3);
  });
});
