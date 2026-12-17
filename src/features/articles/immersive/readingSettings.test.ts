import { describe, expect, it } from "vitest";
import { DEFAULT_READING_SETTINGS } from "../../../types";
import {
  clamp,
  findFocusedParagraph,
  normalizeReadingSettings,
  readingCssVars,
  READING_LIMITS,
} from "./readingSettings";

describe("clamp", () => {
  it("keeps values inside the range", () => {
    expect(clamp(20, 14, 28, 18)).toBe(20);
    expect(clamp(4, 14, 28, 18)).toBe(14);
    expect(clamp(99, 14, 28, 18)).toBe(28);
  });

  it("falls back on NaN", () => {
    expect(clamp(Number.NaN, 14, 28, 18)).toBe(18);
  });
});

describe("normalizeReadingSettings", () => {
  it("leaves valid settings unchanged", () => {
    expect(normalizeReadingSettings(DEFAULT_READING_SETTINGS)).toEqual(DEFAULT_READING_SETTINGS);
  });

  it("clamps out-of-range typography", () => {
    const result = normalizeReadingSettings({
      readingFontSize: 999,
      readingLineHeight: 0.5,
      readingWidth: 100,
      readingTone: "sepia",
    });
    expect(result.readingFontSize).toBe(READING_LIMITS.fontSize.max);
    expect(result.readingLineHeight).toBe(READING_LIMITS.lineHeight.min);
    expect(result.readingWidth).toBe(READING_LIMITS.width.min);
    expect(result.readingTone).toBe("sepia");
  });

  it("repairs invalid tone", () => {
    const result = normalizeReadingSettings({
      ...DEFAULT_READING_SETTINGS,
      readingTone: "neon" as never,
    });
    expect(result.readingTone).toBe("default");
  });
});

describe("readingCssVars", () => {
  it("maps settings to CSS custom properties", () => {
    const vars = readingCssVars({
      readingFontSize: 20,
      readingLineHeight: 2,
      readingWidth: 800,
      readingTone: "warm",
    });
    expect(vars["--reader-font-size"]).toBe("20px");
    expect(vars["--reader-line-height"]).toBe("2");
    expect(vars["--reader-measure"]).toBe("800px");
    expect(vars["--reader-tone"]).toBe("warm");
  });
});

describe("findFocusedParagraph", () => {
  const rects = [
    { top: 0, bottom: 100 },
    { top: 100, bottom: 220 },
    { top: 220, bottom: 400 },
  ];

  it("picks the paragraph containing the focus line", () => {
    expect(findFocusedParagraph(rects, 150)).toBe(1);
  });

  it("picks the nearest paragraph when the line falls in a gap", () => {
    expect(findFocusedParagraph(rects, 550)).toBe(2);
  });

  it("returns -1 for no paragraphs", () => {
    expect(findFocusedParagraph([], 150)).toBe(-1);
  });
});
