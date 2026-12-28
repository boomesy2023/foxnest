/** Shared domain types for Foxnest. */

export type FeedKind = "rss" | "miniflux" | "freshrss";

export interface Feed {
  id: string;
  title: string;
  url: string;
  kind: FeedKind;
  folder: string | null;
  /** Base URL for Miniflux / FreshRSS servers. */
  apiBase: string | null;
  lastFetchedAt: number | null;
  lastError: string | null;
  /** Collapse this feed's articles into one expandable row in mixed timelines. */
  collapsedInList: boolean;
  createdAt: number;
}

export interface Article {
  id: string;
  feedId: string;
  feedTitle: string;
  title: string;
  link: string | null;
  author: string | null;
  summary: string;
  content: string;
  publishedAt: number;
  fetchedAt: number;
  isRead: number;
  isStarred: number;
  /** Canonical fingerprint used for exact-duplicate detection. */
  fingerprint: string;
  /** JSON-encoded string[] of extracted entities. */
  entities: string;
  /** Sanitized HTML supplied by the feed itself (e.g. Readhub daily digest). */
  contentHtml: string;
  /** Cached full text extracted from the original page (empty until fetched). */
  fullContent: string;
  /** Timestamp of the last full-text fetch attempt (0 = never tried). */
  fullContentFetchedAt: number;
  /** Sanitized HTML of the full text, preserving images and links. */
  fullContentHtml: string;
  /** Podcast enclosure URL; empty for ordinary articles. */
  audioUrl: string;
  /** Episode length in seconds from itunes:duration (0 when unknown). */
  audioDurationSecs: number;
  /** Enclosure MIME type, e.g. audio/mpeg. */
  audioMime: string;
  /** Enclosure length in bytes (0 when unknown). */
  audioSize: number;
  /** Cached AI-generated summary (empty until generated). */
  aiSummary: string;
  /** Style used for the cached summary: tldr | bullets | structured. */
  aiSummaryStyle: string;
  /** Engine/model that produced the cached summary. */
  aiSummaryModel: string;
  /** Timestamp of the last summary generation (0 = never). */
  aiSummaryAt: number;
  /** Last reading scroll position as a fraction of scrollable height (0–1). */
  readingProgress: number;
}

/** A piece of content captured from outside the reader (link, image, video or note). */
export type ClippingKind = "link" | "image" | "video" | "note" | "pdf" | "html";

export interface Clipping {
  id: string;
  kind: ClippingKind;
  title: string;
  /** Original web URL for links; empty for local media and notes. */
  url: string;
  summary: string;
  /** Absolute path inside the app sandbox for captured media. */
  mediaPath: string;
  mimeType: string;
  /** JSON-encoded string[] of tags. */
  tags: string;
  /** Where the clipping was captured: share, manual, chrome or note. */
  source: string;
  /** Article this clipping was captured from; empty for standalone clippings. */
  articleId: string;
  createdAt: number;
}

export interface Note {
  id: string;
  articleId: string;
  quote: string;
  createdAt: number;
}

export interface NoteWithArticle extends Note {
  articleTitle: string;
  feedTitle: string;
  articlePublishedAt: number;
}

/** Audio metadata stored alongside an article. */
export type ArticleAudio = Pick<
  Article,
  "audioUrl" | "audioDurationSecs" | "audioMime" | "audioSize"
>;

/** True when an article carries a playable podcast enclosure. */
export function isPodcastEpisode(article: Article): boolean {
  return article.audioUrl.length > 0;
}

/** Left-sidebar article filter: all, unread, one feed, a folder group, or starred. */
export type ArticleFilter =
  | { type: "all" }
  | { type: "unread" }
  | { type: "feed"; id: string }
  | { type: "folder"; name: string }
  | { type: "starred" }
  | { type: "continue" };

export type TranslationEngine = "dictionary" | "openai" | "ollama";

/** Background tone applied to the immersive reading surface. */
export type ReadingTone = "default" | "sepia" | "warm" | "night";

/** Typography knobs tuned from the in-reader immersive panel. */
export interface ReadingSettings {
  readingFontSize: number;
  readingLineHeight: number;
  readingWidth: number;
  readingTone: ReadingTone;
}

export const DEFAULT_READING_SETTINGS: ReadingSettings = {
  readingFontSize: 18,
  readingLineHeight: 1.95,
  readingWidth: 736,
  readingTone: "default",
};

/** Language that translation output should be written in. */
export type TranslationTargetLanguage = "zh-CN" | "zh-TW" | "en" | "ja" | "ko";

/** Visual theme for the generated share image. */
export type ShareCardStyle = "classic" | "night" | "paper" | "minimal";

export function isShareCardStyle(value: unknown): value is ShareCardStyle {
  return value === "classic" || value === "night" || value === "paper" || value === "minimal";
}

export interface Settings extends ReadingSettings {
  theme: "light" | "dark" | "system";
  /** Interface language; independent of translationTargetLanguage. */
  uiLanguage: "zh" | "en";
  /** Automatic refresh interval in minutes; 0 disables startup and periodic refresh. */
  autoRefreshMinutes: number;
  translationEnabled: boolean;
  translationEngine: TranslationEngine;
  translationTargetLanguage: TranslationTargetLanguage;
  translationBaseUrl: string;
  translationModel: string;
  /** Preferred style for generated share images. */
  shareCardStyle: ShareCardStyle;
  /**
   * Automatically drop disposable articles (read, unstarred, no notes) older
   * than this many days. 0 disables automatic cleanup.
   */
  retentionDays: number;
}

export const DEFAULT_SETTINGS: Settings = {
  ...DEFAULT_READING_SETTINGS,
  theme: "system",
  uiLanguage: "zh",
  autoRefreshMinutes: 30,
  translationEnabled: true,
  translationEngine: "dictionary",
  translationTargetLanguage: "zh-CN",
  translationBaseUrl: "",
  translationModel: "",
  shareCardStyle: "classic",
  retentionDays: 0,
};
