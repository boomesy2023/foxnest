import type { Article, Settings, TopicWithArticles } from "../../types";
import { makeId, safeJsonArray } from "../../lib/utils";
import { simplifyText } from "../../lib/zhConvert";
import { extractEntities, extractStrongAnchors, sharedAnchorCount, summarizeLabel, tokenize } from "./tokenizer";
import { headlineSimilarity, overlapCoefficient } from "./similarity";
import {
  addArticleToTopic,
  getArticleEntities,
  listManualTopicsWithArticles,
  setArticleEntities,
} from "./topicRepo";

export interface ClusterDecision {
  action: "merged" | "created" | "skipped" | "exact-duplicate";
  topicId: string | null;
  score?: number;
  topics: TopicWithArticles[];
}

/** How strongly two articles match, after all guardrails are applied. */
interface MatchScore {
  score: number;
  sharedAnchors: number;
  titleScore: number;
}

/**
 * Compare a new article against one topic member.
 *
 * Merge paths (any one is enough):
 *  1. Two shared anchors -> merge (same proper nouns, high precision).
 *  2. One shared anchor + a moderate score -> merge. The original code required
 *     the full similarity threshold here, which rejected many same-story pairs
 *     worded differently (e.g. 苹果发布 iPhone 17 / iPhone 17 登场).
 *  3. No anchor, but both a high title score and decent entity overlap -> merge.
 *  4. CJK bigram overlap (no reliable proper nouns, e.g. 暴雨 / 裁员 reports),
 *     guarded by a high bar so generic words alone cannot merge.
 * Time distance is a soft penalty, with a hard stop at 3x the window.
 */
function scoreAgainstMember(
  article: Article,
  title: string,
  anchors: string[],
  entities: string[],
  member: Article,
  settings: Settings,
): MatchScore | null {
  const windowMs = settings.timeWindowHours * 60 * 60 * 1000;
  const distance = Math.abs(member.publishedAt - article.publishedAt);
  if (distance > windowMs * 3) return null;

  const memberTitle = simplifyText(member.title);
  const memberEntities = safeJsonArray(member.entities);
  const similarity = headlineSimilarity(
    title,
    memberTitle,
    entities.map(simplifyText),
    (memberEntities.length > 0 ? memberEntities : extractEntities(memberTitle)).map(simplifyText),
  );
  const shared = sharedAnchorCount(anchors, extractStrongAnchors(memberTitle));

  const threshold = settings.similarityThreshold;
  // Two anchors are decisive; one anchor needs a moderate score; shared
  // entities from full-text also count as a signal even without title anchors.
  const anchorQualifies =
    shared >= 2 ||
    // A single shared proper noun is already a strong same-story signal; only
    // require a modest headline overlap to avoid a coincidental one-word hit.
    (shared === 1 && (similarity.title >= 0.12 || similarity.combined >= threshold * 0.5)) ||
    (shared === 0 && similarity.entity >= 0.9 && similarity.title >= 0.3);
  // Headline wording path: clearly similar title, independent of anchors.
  const titleQualifies = similarity.title >= 0.55 && similarity.combined >= threshold * 0.85;
  // CJK bigram overlap compensates for weak proper-noun extraction on Chinese.
  const tokensA = tokenize(title);
  const tokensB = tokenize(memberTitle);
  const bigramOverlap = overlapCoefficient(tokensA, tokensB);
  const bigramQualifies = bigramOverlap >= 0.5 && similarity.title >= 0.35;
  if (!anchorQualifies && !titleQualifies && !bigramQualifies) return null;

  // Outside the time window the match must be stronger to compensate.
  const timePenalty = distance > windowMs ? 0.82 : distance > windowMs / 2 ? 0.94 : 1;
  const base = Math.max(
    similarity.combined,
    shared >= 2 ? 0.9 : shared === 1 ? 0.7 : 0,
    titleQualifies ? similarity.title * 0.95 : 0,
    bigramQualifies ? bigramOverlap * 0.9 : 0,
  );
  return { score: base * timePenalty, sharedAnchors: shared, titleScore: similarity.title };
}

/**
 * Decide where a newly fetched article belongs.
 *
 * Guardrails, in order:
 *  1. Same canonical fingerprint -> duplicate, skip entirely.
 *  2. Match by shared anchors OR a clearly similar headline; time distance is
 *     a soft penalty, with a hard stop at 3x the window.
 *  3. Common words such as 软件 / 优惠 / 发布 alone still cannot merge stories.
 */
export async function clusterArticle(
  article: Article,
  settings: Settings,
  topics: TopicWithArticles[],
): Promise<ClusterDecision> {
  const fingerprint = article.fingerprint.trim();

  for (const topic of topics) {
    if (topic.articles.some((existing) => existing.fingerprint === fingerprint && existing.id !== article.id)) {
      return { action: "exact-duplicate", topicId: topic.id, topics };
    }
  }

  const title = simplifyText(article.title);
  let entities = await getArticleEntities(article);
  if (entities.length === 0) {
    entities = extractEntities(`${title} ${simplifyText(article.summary)}`);
    await setArticleEntities(article.id, entities);
    article = { ...article, entities: JSON.stringify(entities) };
  }
  const anchors = extractStrongAnchors(title);

  let bestTopic: TopicWithArticles | null = null;
  let bestScore = 0;

  for (const topic of topics) {
    // Compare against all members, not just the first 10, so large topics can
    // still match a late-arriving article.
    for (const member of topic.articles) {
      const match = scoreAgainstMember(article, title, anchors, entities, member, settings);
      if (match && match.score > bestScore) {
        bestScore = match.score;
        bestTopic = topic;
      }
    }
  }

  if (bestTopic) {
    if (bestTopic.isManual === 1) {
      await addArticleToTopic(bestTopic.id, article.id);
    }
    const articles = [article, ...bestTopic.articles];
    const mergedTopic: TopicWithArticles = {
      ...bestTopic,
      articles,
      updatedAt: Date.now(),
      ...(bestTopic.isManual === 0
        ? {
            label: summarizeLabel(articles.map((item) => simplifyText(item.title))),
            representativeTitle: simplifyText(articles[0].title),
          }
        : {}),
    };
    return {
      action: "merged",
      topicId: bestTopic.id,
      score: bestScore,
      topics: topics.map((topic) => (topic.id === bestTopic.id ? mergedTopic : topic)),
    };
  }

  const now = Date.now();
  const topic: TopicWithArticles = {
    id: makeId("t_"),
    label: summarizeLabel([title]),
    representativeTitle: title,
    createdAt: now,
    updatedAt: now,
    isManual: 0,
    articles: [article],
  };
  return { action: "created", topicId: topic.id, topics: [...topics, topic] };
}

/** Merge two auto topics when their member headlines clearly describe the same story. */
function topicsOverlap(a: TopicWithArticles, b: TopicWithArticles, settings: Settings): boolean {
  if (a.isManual === 1 || b.isManual === 1) return false;
  const windowMs = settings.timeWindowHours * 60 * 60 * 1000;
  // Fast reject before the O(members²) scan: when both topic ranges are more
  // than 3x the window apart, no article pair can pass the time guard below.
  let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
  for (const item of a.articles) {
    if (item.publishedAt < minA) minA = item.publishedAt;
    if (item.publishedAt > maxA) maxA = item.publishedAt;
  }
  for (const item of b.articles) {
    if (item.publishedAt < minB) minB = item.publishedAt;
    if (item.publishedAt > maxB) maxB = item.publishedAt;
  }
  const span = windowMs * 3;
  if (maxA + span < minB || maxB + span < minA) return false;
  let strongPairs = 0;
  for (const left of a.articles) {
    for (const right of b.articles) {
      if (Math.abs(left.publishedAt - right.publishedAt) > windowMs * 3) continue;
      const leftTitle = simplifyText(left.title);
      const rightTitle = simplifyText(right.title);
      const similarity = headlineSimilarity(leftTitle, rightTitle, [], []);
      const shared = sharedAnchorCount(
        extractStrongAnchors(leftTitle),
        extractStrongAnchors(rightTitle),
      );
      const bigram = overlapCoefficient(tokenize(leftTitle), tokenize(rightTitle));
      if (
        shared >= 2 ||
        (shared === 1 && (similarity.title >= 0.12 || similarity.combined >= settings.similarityThreshold * 0.5)) ||
        (similarity.title >= 0.55 && similarity.combined >= settings.similarityThreshold * 0.85) ||
        (bigram >= 0.5 && similarity.title >= 0.35)
      ) {
        strongPairs += 1;
      }
    }
  }
  // One qualifying pair is enough for small topics; larger topics need
  // corroboration to avoid chaining unrelated stories together. The pair tests
  // above already use the relaxed article-level rules, so requiring the raw
  // headline score to also clear similarityThreshold here made same-story
  // topics with different wording impossible to consolidate.
  const minSize = Math.min(a.articles.length, b.articles.length);
  return strongPairs >= Math.min(2, minSize);
}

/** Fold overlapping auto topics into one, keeping manual topics untouched. */
export function consolidateTopics(
  topics: TopicWithArticles[],
  settings: Settings,
): TopicWithArticles[] {
  const result: TopicWithArticles[] = [];
  for (const topic of topics) {
    let target = result.find((candidate) => topicsOverlap(candidate, topic, settings));
    if (!target) {
      result.push(topic);
      continue;
    }
    const combined = [...target.articles, ...topic.articles].sort(
      (a, b) => b.publishedAt - a.publishedAt,
    );
    const merged: TopicWithArticles = {
      ...target,
      articles: combined,
      updatedAt: Math.max(target.updatedAt, topic.updatedAt),
      label: summarizeLabel(combined.map((item) => simplifyText(item.title))),
      representativeTitle: simplifyText(combined[0].title),
    };
    result[result.indexOf(target)] = merged;
    target = merged;
  }
  return result;
}

export async function reclusterAll(
  settings: Settings,
  articles: Article[],
): Promise<{ topics: TopicWithArticles[]; created: number; merged: number }> {
  let workingTopics = await listManualTopicsWithArticles();
  let created = 0;
  let merged = 0;
  const sorted = [...articles].sort((a, b) => a.publishedAt - b.publishedAt);

  for (let index = 0; index < sorted.length; index += 1) {
    const article = sorted[index];
    const decision = await clusterArticle(article, settings, workingTopics);
    workingTopics = decision.topics;
    if (decision.action === "created") created += 1;
    else if (decision.action === "merged") merged += 1;
    // Yield periodically so a cold cluster pass does not freeze the WebView.
    if (index > 0 && index % 25 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  // Second pass: fold auto topics that describe the same story but were formed
  // before the two halves looked similar enough to merge incrementally.
  workingTopics = consolidateTopics(workingTopics, settings);
  return { topics: workingTopics, created, merged };
}

// ---------- startup snapshot ----------
//
// Reclustering 500 articles costs ~1.5s, which used to block the first paint.
// Auto topics are deterministic for a given article set + settings, so cache a
// compact snapshot (topic metadata + article ids) and reuse it on next launch.

const SNAPSHOT_KEY = "foxnest.cluster.snapshot.v1";

interface StoredTopic {
  id: string;
  label: string;
  representativeTitle: string;
  createdAt: number;
  updatedAt: number;
  isManual: number;
  articleIds: string[];
}

interface ClusterSnapshot {
  signature: string;
  settingsKey: string;
  topics: StoredTopic[];
}

function articleSignature(articles: Article[]): string {
  // Sort so order changes (e.g. after a refresh) do not invalidate the cache.
  const entries = articles
    .map((article) => `${article.id}:${article.fingerprint}:${article.publishedAt}`)
    .sort();
  let hash = 5381;
  for (const entry of entries) {
    for (let i = 0; i < entry.length; i += 1) {
      hash = ((hash << 5) + hash + entry.charCodeAt(i)) | 0;
    }
  }
  return hash.toString(36);
}

function clusterSettingsKey(settings: Settings): string {
  return `${settings.aggregationStrength}|${settings.timeWindowHours}|${settings.similarityThreshold}`;
}

export function loadTopicsFromSnapshot(
  articles: Article[],
  settings: Settings,
): TopicWithArticles[] | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const snapshot = JSON.parse(raw) as ClusterSnapshot;
    if (
      snapshot.signature !== articleSignature(articles) ||
      snapshot.settingsKey !== clusterSettingsKey(settings)
    ) return null;
    const byId = new Map(articles.map((article) => [article.id, article]));
    return snapshot.topics
      .map((topic) => ({
        id: topic.id,
        label: topic.label,
        representativeTitle: topic.representativeTitle,
        createdAt: topic.createdAt,
        updatedAt: topic.updatedAt,
        isManual: topic.isManual,
        articles: topic.articleIds
          .map((id) => byId.get(id))
          .filter((article): article is Article => Boolean(article)),
      }))
      .filter((topic) => topic.articles.length > 0);
  } catch {
    return null;
  }
}

export function saveTopicsToSnapshot(
  topics: TopicWithArticles[],
  articles: Article[],
  settings: Settings,
): void {
  try {
    const snapshot: ClusterSnapshot = {
      signature: articleSignature(articles),
      settingsKey: clusterSettingsKey(settings),
      topics: topics.map((topic) => ({
        id: topic.id,
        label: topic.label,
        representativeTitle: topic.representativeTitle,
        createdAt: topic.createdAt,
        updatedAt: topic.updatedAt,
        isManual: topic.isManual,
        articleIds: topic.articles.map((article) => article.id),
      })),
    };
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // Snapshot is an optimization; a full quota or private mode is harmless.
  }
}

