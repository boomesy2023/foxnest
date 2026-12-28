import type { ReviewArticle } from "./dashboardRepo";
import { t } from "../../i18n";

export interface YearSummary {
  year: number;
  total: number;
  read: number;
  /** 12 monthly buckets, index 0 = January. */
  months: number[];
  /** 0 when total is 0. */
  readRatio: number;
}

export interface FeedRank {
  feedId: string;
  title: string;
  count: number;
}

export interface ReadingReview {
  years: YearSummary[];
  /** Highest-count year; null when there is no data. */
  peakYear: YearSummary | null;
  /** Most-read-history feed across all years, up to `topN`. */
  topFeeds: FeedRank[];
  totalRead: number;
  /** Distinct days on which at least one article was published, across history. */
  activeDays: number;
}

function yearOf(timestamp: number): number {
  return new Date(timestamp).getFullYear();
}

/** Build a year-by-year reading review. Pure: safe to unit-test and reuse on web. */
export function buildReadingReview(
  articles: ReviewArticle[],
  topN = 5,
): ReadingReview {
  const byYear = new Map<number, YearSummary>();
  const byFeed = new Map<string, FeedRank>();
  const days = new Set<string>();
  let totalRead = 0;

  for (const article of articles) {
    const published = Number(article.publishedAt) || 0;
    if (published <= 0) continue;
    const year = yearOf(published);
    let summary = byYear.get(year);
    if (!summary) {
      summary = { year, total: 0, read: 0, months: new Array(12).fill(0), readRatio: 0 };
      byYear.set(year, summary);
    }
    summary.total += 1;
    const read = Number(article.isRead) === 1;
    if (read) {
      summary.read += 1;
      totalRead += 1;
    }
    summary.months[new Date(published).getMonth()] += 1;

    const feedId = article.feedId || "__unknown__";
    let rank = byFeed.get(feedId);
    if (!rank) {
      rank = { feedId, title: article.feedTitle || t("未命名订阅源"), count: 0 };
      byFeed.set(feedId, rank);
    }
    rank.count += 1;

    const date = new Date(published);
    days.add(`${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`);
  }

  const years = Array.from(byYear.values())
    .map((summary) => ({
      ...summary,
      readRatio: summary.total ? summary.read / summary.total : 0,
    }))
    .sort((a, b) => a.year - b.year);

  const peakYear = years.reduce<YearSummary | null>(
    (best, current) => (!best || current.total > best.total ? current : best),
    null,
  );
  const topFeeds = Array.from(byFeed.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, topN);

  return { years, peakYear, topFeeds, totalRead, activeDays: days.size };
}
