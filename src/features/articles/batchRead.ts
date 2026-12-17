import type { Article } from "../../types";

export type MarkReadMode = { type: "all" } | { type: "keepRecent"; keep: number };

/**
 * 从给定文章列表中挑出要标为已读的未读文章 id。
 *
 * - all：全部未读
 * - keepRecent：按传入顺序（调用方保证为发布时间倒序）保留前 keep 篇未读，
 *   把更早的未读标为已读。keep 为 0 时等价于全部未读。
 *
 * 已读文章始终跳过，保证操作幂等、撤销语义清晰。
 */
export function selectReadTargets(
  articles: Article[],
  mode: MarkReadMode,
): string[] {
  const unread = articles.filter((article) => !article.isRead);
  if (mode.type === "all") return unread.map((article) => article.id);
  if (mode.keep <= 0) return unread.map((article) => article.id);
  return unread.slice(mode.keep).map((article) => article.id);
}
