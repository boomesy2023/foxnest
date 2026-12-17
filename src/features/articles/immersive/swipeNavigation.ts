/**
 * Horizontal swipe → article navigation. Pure helper kept separate from the
 * DOM hook so the gesture thresholds can be unit-tested.
 *
 * Convention follows page-turning readers: swipe left (finger moves toward the
 * left) reveals the next article; swipe right reveals the previous one.
 */

export type SwipeNavigation = "prev" | "next" | null;

/** Minimum horizontal travel (px) before a gesture counts as a swipe. */
export const SWIPE_MIN_DISTANCE = 60;
/** Horizontal travel must exceed vertical travel by this factor. */
export const SWIPE_HORIZONTAL_BIAS = 1.4;

/**
 * Classify a touch gesture from its start→end delta.
 *
 * Returns null for short gestures, mostly-vertical gestures (so ordinary
 * scrolling is never hijacked), and non-finite input.
 */
export function resolveSwipeNavigation(dx: number, dy: number): SwipeNavigation {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < SWIPE_MIN_DISTANCE) return null;
  if (absX < absY * SWIPE_HORIZONTAL_BIAS) return null;
  return dx < 0 ? "next" : "prev";
}
