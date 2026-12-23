import { describe, expect, it } from "vitest";
import { isReadingInProgress } from "./readingProgress";

describe("isReadingInProgress", () => {
  it("only marks partially read articles", () => {
    expect(isReadingInProgress(0)).toBe(false);
    expect(isReadingInProgress(0.02)).toBe(false);
    expect(isReadingInProgress(0.06)).toBe(true);
    expect(isReadingInProgress(0.5)).toBe(true);
    expect(isReadingInProgress(0.97)).toBe(true);
    expect(isReadingInProgress(0.98)).toBe(false);
    expect(isReadingInProgress(1)).toBe(false);
  });
});
