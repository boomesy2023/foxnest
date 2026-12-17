import { describe, expect, it } from "vitest";
import { resolveSwipeNavigation, SWIPE_HORIZONTAL_BIAS, SWIPE_MIN_DISTANCE } from "./swipeNavigation";

describe("resolveSwipeNavigation", () => {
  it("maps swipe left to next and swipe right to previous", () => {
    expect(resolveSwipeNavigation(-120, 5)).toBe("next");
    expect(resolveSwipeNavigation(120, -5)).toBe("prev");
  });

  it("ignores gestures shorter than the distance threshold", () => {
    expect(resolveSwipeNavigation(-(SWIPE_MIN_DISTANCE - 1), 0)).toBeNull();
    expect(resolveSwipeNavigation(20, 10)).toBeNull();
    expect(resolveSwipeNavigation(0, 0)).toBeNull();
  });

  it("ignores mostly-vertical gestures so scrolling still works", () => {
    expect(resolveSwipeNavigation(40, 200)).toBeNull();
    expect(resolveSwipeNavigation(80, 80)).toBeNull();
    // Just inside the bias: horizontal must exceed vertical by 1.4x.
    expect(resolveSwipeNavigation(140, 100)).toBe("prev");
    expect(resolveSwipeNavigation(100, SWIPE_HORIZONTAL_BIAS * 100)).toBeNull();
  });

  it("ignores non-finite deltas", () => {
    expect(resolveSwipeNavigation(Number.NaN, 0)).toBeNull();
    expect(resolveSwipeNavigation(0, Number.POSITIVE_INFINITY)).toBeNull();
  });
});
