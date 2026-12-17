import { fetchUrl, isTauri } from "../../lib/db";
import { stripHtml, truncate } from "../../lib/utils";
import { sanitizeHtml } from "../articles/fullTextService";
import { findArticleByFingerprint, insertArticle, setArticleAudio, setArticleContentHtml } from "../articles/articleRepo";
import type { Article, ArticleAudio, Feed } from "../../types";
import { updateFeed } from "./feedRepo";

/** Canonicalize a link for dedup: drop tracking params and trailing slash. */
export function canonicalize(link: string | null | undefined): string {
  if (!link) return "";
  try {
    const url = new URL(link);
    const drop = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"];
    drop.forEach((key) => url.searchParams.delete(key));
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return link.trim().replace(/\/$/, "");
  }
}

export interface ParsedFeed {
  title: string;
  items: Array<{
    guid: string;
    title: string;
    link: string | null;
    author: string | null;
    summary: string;
    content: string;
    /** Sanitized feed HTML for full articles, structured digests and collections. */
    contentHtml: string;
    publishedAt: number;
    /** Podcast enclosure metadata; all empty/zero for ordinary articles. */
    audio: ArticleAudio;
  }>;
}

const EMPTY_AUDIO: ArticleAudio = {
  audioUrl: "",
  audioDurationSecs: 0,
  audioMime: "",
  audioSize: 0,
};

/** Only real audio enclosures count — RSS image enclosures must not become "episodes". */
function isAudioEnclosure(type: string | null, url: string | null): boolean {
  if (type?.toLowerCase().startsWith("audio/")) return true;
  return Boolean(url && /\.(mp3|m4a|m4b|aac|ogg|oga|opus|wav|flac)(\?|#|$)/i.test(url));
}

/** Parse itunes:duration in SS, MM:SS or HH:MM:SS form. */
function parseItunesDuration(raw: string): number {
  const parts = raw.trim().split(":").map((part) => Number(part.replace(/,/g, "").trim()));
  if (parts.length === 0 || parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  return Math.round(parts.reduce((total, part) => total * 60 + part, 0));
}

/**
 * Read a podcast enclosure from RSS 2.0 (<enclosure>) or Atom
 * (<link rel="enclosure">), plus the itunes:duration hint.
 */
function extractAudio(el: Element, baseUrl: string): ArticleAudio {
  const enclosures = Array.from(el.children).filter(
    (node) => node.localName === "enclosure" ||
      (node.localName === "link" && node.getAttribute("rel") === "enclosure"),
  );
  const source = enclosures.find((node) =>
    isAudioEnclosure(node.getAttribute("type"), node.getAttribute("url") ?? node.getAttribute("href")),
  );
  if (!source) return EMPTY_AUDIO;

  const rawUrl = source.getAttribute("url") ?? source.getAttribute("href") ?? "";
  const url = resolveHttpUrl(rawUrl, baseUrl);
  if (!url) return EMPTY_AUDIO;
  const size = Number(source.getAttribute("length") ?? 0);
  const durationText = childText(el, "itunes:duration", "duration");
  return {
    audioUrl: url,
    audioDurationSecs: parseItunesDuration(durationText),
    audioMime: source.getAttribute("type") ?? "",
    audioSize: Number.isFinite(size) && size > 0 ? Math.trunc(size) : 0,
  };
}

function childElement(el: Element, name: string): Element | null {
  const localName = name.split(":").pop() ?? name;
  return Array.from(el.children).find((child) =>
    child.localName === name || child.localName === localName,
  ) ?? null;
}

/** Read direct child text by tag name, tolerating namespaced tags (content:encoded). */
function childText(el: Element, ...names: string[]): string {
  for (const name of names) {
    const child = childElement(el, name);
    if (child?.textContent?.trim()) return child.textContent.trim();
  }
  return "";
}

/** Some sites return an HTML challenge page with HTTP 200 instead of RSS. */
function looksLikeHtml(xml: string): boolean {
  const head = xml.trimStart().slice(0, 512).toLowerCase();
  if (head.startsWith("{") || head.startsWith("[")) return false;
  return head.startsWith("<!doctype html") || /^<html[\s>]/.test(head);
}

const FEED_ACCEPT = "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml;q=0.9, */*;q=0.8";

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function resolveHttpUrl(value: string | null | undefined, baseUrl: string): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    const url = baseUrl ? new URL(raw, baseUrl) : new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function parseFeedDate(...values: Array<string | null | undefined>): number {
  for (const value of values) {
    if (!value) continue;
    const time = Date.parse(value);
    if (Number.isFinite(time)) return time;
  }
  return Date.now();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function recordString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value.trim() : "";
}

function isFullFeedContent(rawContent: string): boolean {
  if (rawContent.length < 800) return false;
  try {
    const holder = document.createElement("div");
    holder.innerHTML = rawContent;
    const textLength = (holder.textContent ?? "").trim().length;
    const blocks = holder.querySelectorAll("p, li").length;
    const images = holder.querySelectorAll("img").length;
    return textLength >= 800 && (blocks >= 4 || (images >= 2 && blocks >= 2));
  } catch {
    return false;
  }
}

function feedContentHtml(
  rawContent: string,
  link: string | null,
  title: string,
  hasFullSource: boolean,
): string {
  const morningBrief = /data-ifanr-layout\s*=\s*["']?morning-(?:toc|section)\b/i.test(rawContent);
  const headlineCollection = isHeadlineCollection(rawContent, title);
  const fullContent = hasFullSource && isFullFeedContent(rawContent);
  const listItems = (rawContent.match(/<li\b/gi) ?? []).length;
  const links = (rawContent.match(/<a\b/gi) ?? []).length;
  if (!fullContent && !morningBrief && !headlineCollection && (listItems < 2 || links < 2)) return "";
  try {
    const html = morningBrief
      ? prepareMorningBriefHtml(rawContent)
      : headlineCollection
        ? prepareHeadlineCollectionHtml(rawContent, title)
        : rawContent;
    const holder = document.createElement("div");
    if (fullContent && !morningBrief && !headlineCollection) holder.className = "feed-full-content";
    holder.innerHTML = html;
    return sanitizeHtml(holder.outerHTML, link ?? "").slice(0, 200000);
  } catch {
    return "";
  }
}

function isHeadlineCollection(rawContent: string, title: string): boolean {
  if (!/^(?:派早报|早报|日报|晚报|晨报|周报|周刊|简报|今日(?:要闻|速览)|本周看什么|本周读什么|本月玩什么)/.test(title)) {
    return false;
  }
  const holder = document.createElement("div");
  holder.innerHTML = rawContent;
  return Array.from(holder.children).filter((item) => item.tagName === "P" && item.textContent?.trim()).length >= 3;
}

function prepareHeadlineCollectionHtml(rawContent: string, title: string): string {
  const holder = document.createElement("div");
  holder.innerHTML = rawContent;
  const overview = document.createElement("div");
  overview.className = "collection-overview";
  const heading = document.createElement("div");
  heading.className = "collection-overview-title";
  heading.textContent = /早报/.test(title) ? "今日速览" : "内容提要";
  overview.append(heading);

  let list = document.createElement("ol");
  let pendingHeading: HTMLElement | null = null;
  for (const item of Array.from(holder.children)) {
    if (item.tagName !== "P") continue;
    const text = (item.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text || /^查看全文$/.test(text)) continue;
    if (/^(?:看看就行的简讯|少数派的近期动态|你可能错过的好文章|今日简讯|近期动态|值得一看|推荐阅读)$/.test(text)) {
      if (list.children.length > 0) overview.append(list);
      pendingHeading = document.createElement("h3");
      pendingHeading.className = "collection-subheading";
      pendingHeading.textContent = text;
      list = document.createElement("ol");
      continue;
    }
    if (pendingHeading) {
      overview.append(pendingHeading);
      pendingHeading = null;
    }
    const row = document.createElement("li");
    row.textContent = text;
    list.append(row);
  }
  if (list.children.length > 0) overview.append(list);
  return overview.outerHTML;
}

// Preserve layout hints as classes before sanitization drops data attributes and section wrappers.
function prepareMorningBriefHtml(rawContent: string): string {
  const holder = document.createElement("div");
  holder.innerHTML = rawContent;
  const markedTocItems = Array.from(holder.querySelectorAll<HTMLElement>('[data-ifanr-layout="morning-toc"]'));
  const sourceCover = markedTocItems.find((item) => item.querySelector('img:not([src*="/emoji/"])'));
  const overviewItems: HTMLElement[] = [];

  if (sourceCover) {
    const firstSection = holder.querySelector('[data-ifanr-layout="morning-section"]');
    overviewItems.push(...Array.from(holder.querySelectorAll<HTMLElement>("p")).filter((item) => {
      const afterCover = Boolean(sourceCover.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING);
      const beforeNews = !firstSection || Boolean(firstSection.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_PRECEDING);
      return afterCover && beforeNews && Boolean(item.textContent?.trim());
    }));

    const cover = document.createElement("div");
    cover.className = "morning-cover";
    const coverImage = sourceCover.querySelector("img")!.cloneNode(true) as HTMLImageElement;
    coverImage.removeAttribute("width");
    coverImage.removeAttribute("height");
    cover.append(coverImage);
    sourceCover.replaceWith(cover);
  } else {
    overviewItems.push(...markedTocItems.filter((item) => item.textContent?.trim()));
  }

  if (overviewItems.length > 0) {
    const overview = document.createElement("div");
    overview.className = "morning-overview";
    overviewItems[0].before(overview);
    for (const item of overviewItems) {
      const row = document.createElement("p");
      row.className = "morning-toc-item";
      const icon = item.querySelector('img[src*="/emoji/"]')?.cloneNode(true);
      if (icon) row.append(icon);
      row.append(document.createTextNode((item.textContent ?? "").replace(/\s+/g, " ").trim()));
      item.replaceWith(row);
      overview.append(row);
    }
  }
  for (const section of Array.from(holder.querySelectorAll<HTMLElement>('section[data-ifanr-layout="morning-section"]'))) {
    const group = document.createElement("div");
    group.className = "morning-section";
    const label = section.querySelector("img")?.getAttribute("alt")?.trim();
    if (label) {
      const title = document.createElement("span");
      title.className = "morning-section-title";
      title.textContent = label;
      group.append(title);
    }
    section.replaceWith(group);
  }
  return holder.innerHTML;
}

/** Build the www / naked-domain twin of a URL, if one exists. */
function alternateHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname;
    // Skip localhost, IP addresses and other hosts without a dotted domain.
    if (!host.includes(".")) return null;
    parsed.hostname = host.startsWith("www.") ? host.slice(4) : `www.${host}`;
    return parsed.toString();
  } catch {
    return null;
  }
}

async function fetchFeedViaProxy(url: string, timeoutSecs: number): Promise<{ status: number; body: string }> {
  const endpoint = new URL("/functions/v1/app/api/feed", window.location.origin);
  endpoint.searchParams.set("url", url);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutSecs * 1000);
  try {
    const response = await fetch(endpoint, {
      headers: { Accept: FEED_ACCEPT },
      signal: controller.signal,
      cache: "no-store",
    });
    const body = await response.text();
    if (response.status >= 500) {
      let message = "订阅源代理暂时不可用，请稍后重试";
      try {
        const payload = JSON.parse(body) as { error?: unknown };
        if (typeof payload.error === "string") message = payload.error;
      } catch {
        // The gateway may return HTML for an unavailable function.
      }
      throw new Error(message);
    }
    return { status: response.status, body };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error(`订阅源代理请求超时（${timeoutSecs} 秒）`);
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchFeedTarget(url: string, timeoutSecs: number): Promise<{ status: number; body: string }> {
  try {
    return await fetchUrl(url, { Accept: FEED_ACCEPT }, timeoutSecs);
  } catch (error) {
    if (isTauri()) throw error;
    return fetchFeedViaProxy(url, timeoutSecs);
  }
}

/**
 * Fetch a feed, retrying the www/naked-domain twin when the original address
 * answers with an HTML page (typically a WAF challenge such as 36kr.com/feed,
 * while www.36kr.com/feed serves the real RSS).
 */
async function fetchFeedResponse(
  url: string,
  timeoutSecs: number,
): Promise<{ status: number; body: string }> {
  const primary = await fetchFeedTarget(url, timeoutSecs);
  if (primary.status >= 400 || !looksLikeHtml(primary.body)) return primary;

  const alternate = alternateHost(url);
  if (alternate && alternate !== url) {
    try {
      const retry = await fetchFeedTarget(alternate, timeoutSecs);
      if (retry.status < 400 && !looksLikeHtml(retry.body)) return retry;
    } catch {
      // Keep the original response so the caller reports its specific error.
    }
  }
  return primary;
}

interface ParsedItemInput {
  guid: string;
  title: string;
  link: string | null;
  author: string | null;
  summary: string;
  summaryIsHtml: boolean;
  content: string;
  contentIsHtml: boolean;
  hasFullSource: boolean;
  publishedAt: number;
  audio: ArticleAudio;
  baseUrl: string;
}

function createParsedItem(input: ParsedItemInput): ParsedFeed["items"][number] {
  const plainContent = input.contentIsHtml ? stripHtml(input.content) : normalizeText(input.content);
  const plainSummary = input.summaryIsHtml ? stripHtml(input.summary) : normalizeText(input.summary);
  return {
    guid: input.guid,
    title: input.title || "无标题",
    link: input.link,
    author: input.author,
    summary: truncate(plainSummary || plainContent, 400),
    content: plainContent.slice(0, 6000),
    contentHtml: input.contentIsHtml
      ? feedContentHtml(input.content, input.link ?? input.baseUrl, input.title, input.hasFullSource)
      : "",
    publishedAt: input.publishedAt,
    audio: input.audio,
  };
}

function inheritedXmlBase(el: Element, fallback: string): string {
  const declarations: string[] = [];
  let current: Element | null = el;
  while (current) {
    const declared = Array.from(current.attributes).find((attr) =>
      attr.localName === "base" && attr.namespaceURI === "http://www.w3.org/XML/1998/namespace",
    )?.value;
    if (declared) declarations.unshift(declared);
    current = current.parentElement;
  }
  return declarations.reduce(
    (base, declared) => resolveHttpUrl(declared, base) ?? base,
    fallback,
  );
}

function atomPlainText(el: Element | null): string {
  if (!el) return "";
  const raw = el.textContent ?? "";
  return el.getAttribute("type") === "html" ? stripHtml(raw) : normalizeText(raw);
}

function atomAuthor(entry: Element, feed: Element | null): string | null {
  const source = childElement(entry, "source");
  const author = childElement(entry, "author") ?? (source ? childElement(source, "author") : null) ??
    (feed ? childElement(feed, "author") : null);
  if (!author) return childText(entry, "dc:creator") || null;
  return childText(author, "name") || normalizeText(author.textContent ?? "") || null;
}

function atomContent(entry: Element): { raw: string; isHtml: boolean; hasFullSource: boolean } {
  const content = childElement(entry, "content") ?? childElement(entry, "summary");
  if (!content) return { raw: "", isHtml: false, hasFullSource: false };
  const type = (content.getAttribute("type") ?? "text").toLowerCase();
  if (type === "xhtml") {
    return { raw: content.innerHTML, isHtml: true, hasFullSource: true };
  }
  return {
    raw: content.textContent ?? "",
    isHtml: type === "html",
    hasFullSource: true,
  };
}

function jsonAuthors(item: Record<string, unknown>, feed: Record<string, unknown>): string | null {
  for (const record of [item, feed]) {
    const authors = Array.isArray(record.authors) ? record.authors : [];
    const names = authors.map((value) => {
      const author = asRecord(value);
      return author ? recordString(author, "name") : typeof value === "string" ? value.trim() : "";
    }).filter(Boolean);
    if (names.length > 0) return names.join("、");
    const legacy = asRecord(record.author);
    const legacyName = recordString(record, "author") || (legacy ? recordString(legacy, "name") : "");
    if (legacyName) return legacyName;
  }
  return null;
}

function jsonAudio(item: Record<string, unknown>, baseUrl: string): ArticleAudio {
  const attachments = Array.isArray(item.attachments) ? item.attachments : [];
  const source = attachments.map(asRecord).find((attachment): attachment is Record<string, unknown> => {
    if (!attachment) return false;
    const url = recordString(attachment, "url");
    return isAudioEnclosure(recordString(attachment, "mime_type") || null, url || null);
  });
  if (!source) return EMPTY_AUDIO;
  const url = resolveHttpUrl(recordString(source, "url"), baseUrl);
  if (!url) return EMPTY_AUDIO;
  const duration = Number(source.duration_in_seconds ?? 0);
  const size = Number(source.size_in_bytes ?? 0);
  return {
    audioUrl: url,
    audioDurationSecs: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 0,
    audioMime: recordString(source, "mime_type"),
    audioSize: Number.isFinite(size) && size > 0 ? Math.trunc(size) : 0,
  };
}

function parseJsonFeed(json: string, baseUrl: string): ParsedFeed {
  let payload: unknown;
  try {
    payload = JSON.parse(json);
  } catch {
    throw new Error("JSON Feed 解析失败：内容不是合法 JSON");
  }
  const feed = asRecord(payload);
  if (!feed || !Array.isArray(feed.items)) throw new Error("不是有效的 JSON Feed（缺少 items 数组）");

  const items = feed.items.map((value, index) => {
    const item = asRecord(value);
    if (!item) return null;
    const link = resolveHttpUrl(recordString(item, "url"), baseUrl);
    const contentHtml = recordString(item, "content_html");
    const contentText = recordString(item, "content_text");
    return createParsedItem({
      guid: recordString(item, "id") || link || `idx-${index}`,
      title: recordString(item, "title") || "无标题",
      link,
      author: jsonAuthors(item, feed),
      summary: recordString(item, "summary"),
      summaryIsHtml: false,
      content: contentHtml || contentText,
      contentIsHtml: Boolean(contentHtml),
      hasFullSource: Boolean(contentHtml || contentText),
      publishedAt: parseFeedDate(recordString(item, "date_published"), recordString(item, "date_modified")),
      audio: jsonAudio(item, baseUrl),
      baseUrl,
    });
  }).filter((item): item is ParsedFeed["items"][number] => item !== null);

  return { title: recordString(feed, "title") || "未命名订阅", items };
}

function rdfReference(el: Element): string | null {
  return Array.from(el.attributes).find((attr) =>
    (attr.localName === "about" || attr.localName === "resource") &&
    attr.namespaceURI === "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  )?.value ?? null;
}

function orderRdfItems(root: Element, items: Element[]): Element[] {
  const itemsContainer = Array.from(root.children).find((el) => el.localName === "items");
  const sequence = itemsContainer ? Array.from(itemsContainer.children).find((el) => el.localName === "Seq") : null;
  if (!sequence) return items;
  const byAbout = new Map<string, Element>();
  for (const item of items) {
    const about = rdfReference(item);
    if (about) byAbout.set(about, item);
  }
  const ordered = Array.from(sequence.children)
    .filter((el) => el.localName === "li")
    .map((el) => {
      const about = rdfReference(el);
      return about ? byAbout.get(about) : undefined;
    })
    .filter((item): item is Element => Boolean(item));
  const seen = new Set(ordered);
  return [...ordered, ...items.filter((item) => !seen.has(item))];
}

/** Parse RSS 1.0/2.0, Atom 1.0 and JSON Feed using browser-native parsers. */
export async function parseRssXml(xml: string, baseUrl = ""): Promise<ParsedFeed> {
  const clean = xml.replace(/^\uFEFF/, "").trim();
  if (clean.startsWith("{") || clean.startsWith("[")) return parseJsonFeed(clean, baseUrl);
  if (looksLikeHtml(clean)) {
    const bodyOnly = clean.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ");
    const hint = stripHtml(bodyOnly).replace(/\s+/g, " ").trim().slice(0, 80);
    throw new Error(`站点返回的是网页而非 RSS（可能被安全检测拦截）：${hint || "HTML 页面"}`);
  }

  const doc = new DOMParser().parseFromString(clean, "text/xml");
  const parseError = doc.getElementsByTagName("parsererror")[0];
  if (parseError) throw new Error(`XML 解析失败：${parseError.textContent?.slice(0, 120)}`);

  const root = doc.documentElement;
  const feed = root.localName === "feed" ? root : Array.from(root.children).find((el) => el.localName === "feed") ?? null;
  const channel = root.localName === "channel" ? root : Array.from(root.children).find((el) => el.localName === "channel") ?? null;
  const containers = [root, ...Array.from(root.children).filter((el) => el.localName === "channel" || el.localName === "feed")];
  let itemNodes = containers.flatMap((container) => Array.from(container.children))
    .filter((el) => el.localName === "item" || el.localName === "entry");
  if (root.localName === "RDF") itemNodes = orderRdfItems(root, itemNodes);
  const isAtom = Boolean(feed) || itemNodes.some((item) => item.localName === "entry");
  const title = feed
    ? atomPlainText(childElement(feed, "title"))
    : normalizeText(channel ? childText(channel, "title") : "");

  const items = itemNodes.map((item, index) => {
    const itemBase = inheritedXmlBase(item, baseUrl);
    if (isAtom && item.localName === "entry") {
      const linkEl = Array.from(item.children).find((el) =>
        el.localName === "link" && (el.getAttribute("rel") === "alternate" || !el.getAttribute("rel")),
      );
      const link = resolveHttpUrl(linkEl?.getAttribute("href") ?? childText(item, "link"), itemBase);
      const content = atomContent(item);
      const rawContent = content.raw;
      return createParsedItem({
        guid: childText(item, "id") || link || `idx-${index}`,
        title: atomPlainText(childElement(item, "title")) || "无标题",
        link,
        author: atomAuthor(item, feed),
        summary: atomPlainText(childElement(item, "summary")),
        summaryIsHtml: false,
        content: rawContent,
        contentIsHtml: content.isHtml,
        hasFullSource: content.hasFullSource,
        publishedAt: parseFeedDate(
          childText(item, "published", "issued"),
          childText(item, "updated", "modified", "created"),
          childText(item, "dc:date"),
        ),
        audio: extractAudio(item, itemBase),
        baseUrl: itemBase,
      });
    }

    const link = resolveHttpUrl(childText(item, "link"), itemBase) ??
      resolveHttpUrl(childText(item, "guid"), itemBase);
    const rawContent = childText(item, "content:encoded", "content", "description", "dc:description", "summary");
    return createParsedItem({
      guid: childText(item, "guid", "id") || link || `idx-${index}`,
      title: normalizeText(childText(item, "title")) || "无标题",
      link,
      author: childText(item, "dc:creator", "author", "creator") || null,
      summary: childText(item, "description", "dc:description", "summary"),
      summaryIsHtml: true,
      content: rawContent,
      contentIsHtml: true,
      hasFullSource: true,
      publishedAt: parseFeedDate(
        childText(item, "pubDate", "dc:date"),
        childText(item, "updated", "date", "lastBuildDate"),
      ),
      audio: extractAudio(item, itemBase),
      baseUrl: itemBase,
    });
  });

  return { title: title || "未命名订阅", items };
}

export interface RefreshResult {
  added: number;
  duplicates: number;
  total: number;
  error?: string;
}

/** Give a specific, actionable message for anti-bot responses instead of a bare HTTP code. */
function describeHttpError(status: number, body: string): string {
  const head = body.slice(0, 2000).toLowerCase();
  if (
    head.includes("just a moment") ||
    head.includes("cf-mitigated") ||
    head.includes("challenges.cloudflare.com") ||
    head.includes("cf-browser-verification")
  ) {
    return "站点启用了 Cloudflare 人机验证：请点击该订阅源右侧的盾牌按钮，在弹出窗口完成验证后会自动抓取。";
  }
  if (status === 403) {
    return "HTTP 403：站点拒绝抓取（可能有人机验证或访问限制）";
  }
  return `HTTP ${status}`;
}

/** Fetch, parse, dedup by canonical link, and persist new articles for one feed. */
export async function refreshRssFeed(feed: Feed): Promise<RefreshResult> {
  try {
    const result = await fetchFeedResponse(feed.url, 25);
    if (result.status >= 400) {
      return { added: 0, duplicates: 0, total: 0, error: describeHttpError(result.status, result.body) };
    }
    const parsed = await parseRssXml(result.body, feed.url);
    let added = 0;
    let duplicates = 0;

    for (const item of parsed.items) {
      const fingerprint = canonicalize(item.link) || item.guid;
      const existing = await findArticleByFingerprint(fingerprint);
      if (existing) {
        duplicates += 1;
        // Backfill data introduced after these articles were first saved.
        if (item.contentHtml && !existing.contentHtml) {
          await setArticleContentHtml(existing.id, item.contentHtml);
        }
        if (item.audio.audioUrl && !existing.audioUrl) {
          await setArticleAudio(existing.id, item.audio);
        }
        continue;
      }
      const article: Article = {
        id: `a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        feedId: feed.id,
        feedTitle: feed.title,
        title: item.title,
        link: item.link,
        author: item.author,
        summary: item.summary,
        content: item.content,
        publishedAt: item.publishedAt,
        fetchedAt: Date.now(),
        isRead: 0,
        isStarred: 0,
        fingerprint,
        entities: "[]",
        contentHtml: item.contentHtml,
        fullContent: "",
        fullContentFetchedAt: 0,
        fullContentHtml: "",
        ...item.audio,
        aiSummary: "",
        aiSummaryStyle: "",
        aiSummaryModel: "",
        aiSummaryAt: 0,
      };
      await insertArticle(article);
      added += 1;
    }

    await updateFeed(feed.id, { title: parsed.title || feed.title, lastFetchedAt: Date.now() });
    return { added, duplicates, total: parsed.items.length };
  } catch (error) {
    return {
      added: 0,
      duplicates: 0,
      total: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Probe a feed URL and return its title, for the add-feed dialog. */
export async function probeFeedTitle(url: string): Promise<string> {
  const result = await fetchFeedResponse(url, 15);
  if (result.status >= 400) throw new Error(describeHttpError(result.status, result.body));
  const parsed = await parseRssXml(result.body, url);
  return parsed.title;
}
