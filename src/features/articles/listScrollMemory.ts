import type { ArticleFilter } from "../../types";

/** Session-only list scroll positions, keyed by filter so returning to a list
 * restores where the user left off without persisting transient UI state. */
const positions = new Map<string, number>();

/** Stable key for an article filter, used to isolate each list's scroll offset. */
export function filterScrollKey(filter: ArticleFilter): string {
  switch (filter.type) {
    case "feed":
      return `feed:${filter.id}`;
    case "folder":
      return `folder:${filter.name}`;
    default:
      return filter.type;
  }
}

export function getListScroll(key: string): number {
  return positions.get(key) ?? 0;
}

export function setListScroll(key: string, top: number): void {
  positions.set(key, Math.max(0, top));
}
