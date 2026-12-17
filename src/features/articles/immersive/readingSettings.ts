import { DEFAULT_READING_SETTINGS, type ReadingSettings, type ReadingTone } from "../../../types";

/** Bounds the immersive panel may dial within; also guards restored/corrupt settings. */
export const READING_LIMITS = {
  fontSize: { min: 14, max: 28, step: 1 },
  lineHeight: { min: 1.4, max: 2.4, step: 0.05 },
  width: { min: 520, max: 1080, step: 24 },
} as const;

export const READING_TONES: Array<{ value: ReadingTone; label: string }> = [
  { value: "default", label: "默认" },
  { value: "sepia", label: "羊皮纸" },
  { value: "warm", label: "暖白" },
  { value: "night", label: "纯黑" },
];

/** Clamp any value into a closed range (NaN falls back to `fallback`). */
export function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/** Normalize a full settings patch so persisted values can never break the layout. */
export function normalizeReadingSettings(settings: ReadingSettings): ReadingSettings {
  return {
    readingFontSize: clamp(
      settings.readingFontSize,
      READING_LIMITS.fontSize.min,
      READING_LIMITS.fontSize.max,
      DEFAULT_READING_SETTINGS.readingFontSize,
    ),
    readingLineHeight: clamp(
      settings.readingLineHeight,
      READING_LIMITS.lineHeight.min,
      READING_LIMITS.lineHeight.max,
      DEFAULT_READING_SETTINGS.readingLineHeight,
    ),
    readingWidth: clamp(
      settings.readingWidth,
      READING_LIMITS.width.min,
      READING_LIMITS.width.max,
      DEFAULT_READING_SETTINGS.readingWidth,
    ),
    readingTone: READING_TONES.some((tone) => tone.value === settings.readingTone)
      ? settings.readingTone
      : DEFAULT_READING_SETTINGS.readingTone,
  };
}

/** CSS custom properties applied to the immersive surface. */
export function readingCssVars(settings: ReadingSettings): Record<string, string> {
  const safe = normalizeReadingSettings(settings);
  return {
    "--reader-font-size": `${safe.readingFontSize}px`,
    "--reader-line-height": String(safe.readingLineHeight),
    "--reader-measure": `${safe.readingWidth}px`,
    "--reader-tone": safe.readingTone,
  };
}

/**
 * Which paragraph is being read, given viewport-relative rects and the focus line's Y.
 * Returns -1 when no rect crosses or is nearest to the focus line.
 */
export function findFocusedParagraph(
  rects: ReadonlyArray<{ top: number; bottom: number }>,
  focusY: number,
): number {
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < rects.length; index += 1) {
    const rect = rects[index];
    const distance = rect.top <= focusY && rect.bottom >= focusY
      ? 0
      : Math.min(Math.abs(rect.top - focusY), Math.abs(rect.bottom - focusY));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
      if (distance === 0) break;
    }
  }
  return best;
}
