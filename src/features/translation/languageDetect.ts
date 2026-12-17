/**
 * Lightweight, dependency-free language detection used to skip translation
 * when an article is already in the reader's target language. This is a
 * heuristic based on character scripts, not a full NLP classifier: it is
 * fast, works offline, and is intentionally conservative (it only claims a
 * language when there is enough evidence) so it never translates something
 * that should have been left alone.
 */

import { DEFAULT_SETTINGS, type TranslationTargetLanguage } from "../../types";

export type TargetLanguage = TranslationTargetLanguage;

export const TARGET_LANGUAGES: Array<{ value: TargetLanguage; label: string; englishName: string }> = [
  { value: "zh-CN", label: "简体中文", englishName: "Simplified Chinese" },
  { value: "zh-TW", label: "繁體中文", englishName: "Traditional Chinese" },
  { value: "en", label: "English", englishName: "English" },
  { value: "ja", label: "日本語", englishName: "Japanese" },
  { value: "ko", label: "한국어", englishName: "Korean" },
];

export const DEFAULT_TARGET_LANGUAGE: TargetLanguage = DEFAULT_SETTINGS.translationTargetLanguage;

/** Script families we can distinguish from characters alone. */
export type ScriptFamily = "zh" | "en" | "ja" | "ko" | "unknown";

const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const HIRAGANA = /[\u3041-\u3096]/g;
const KATAKANA = /[\u30a1-\u30fa\u30fc]/g;
const HANGUL = /[\uac00-\ud7a3\u1100-\u11ff]/g;
const LATIN = /[A-Za-z]/g;

function countMatches(text: string, regex: RegExp): number {
  const matches = text.match(regex);
  return matches ? matches.length : 0;
}

/**
 * Detect the dominant script of a text sample. CJK ideographs are shared by
 * Chinese and Japanese, so Japanese is identified by the presence of kana.
 * KoreanHangul and Latin are unambiguous.
 *
 * The sample is capped so a very long article with a short foreign quote
 * cannot be misclassified; the leading portion carries the language signal.
 */
export function detectScript(text: string, sampleLimit = 2000): ScriptFamily {
  const sample = text.slice(0, sampleLimit);
  const han = countMatches(sample, HAN);
  const hiragana = countMatches(sample, HIRAGANA);
  const katakana = countMatches(sample, KATAKANA);
  const hangul = countMatches(sample, HANGUL);
  const latin = countMatches(sample, LATIN);

  // Too little signal to make a confident call.
  const total = han + hiragana + katakana + hangul + latin;
  if (total < 12) return "unknown";

  const kana = hiragana + katakana;

  // Kana never appears in Chinese text, so even a modest amount is decisive.
  if (kana >= 3) return "ja";
  // Hangul never appears in Chinese/Japanese text.
  if (hangul >= 3) return "ko";

  // Chinese vs Latin: whichever script dominates the sample. Japanese without
  // kana is extremely rare and is intentionally treated as Chinese here.
  if (han > latin * 2 && han >= 8) return "zh";
  if (latin > han * 2 && latin >= 8) return "en";

  return "unknown";
}

/** Map a target language to the script family that counts as "already translated". */
export function targetScript(language: TargetLanguage): ScriptFamily {
  switch (language) {
    case "zh-CN":
    case "zh-TW":
      return "zh";
    case "ja":
      return "ja";
    case "ko":
      return "ko";
    case "en":
      return "en";
  }
}

/**
 * True when the text is confidently detected as the target language and
 * translation can be skipped. Unknown script is never skipped, so a short or
 * mixed snippet still goes through the normal path rather than being wrongly
 * suppressed.
 */
export function isAlreadyTargetLanguage(text: string, language: TargetLanguage): boolean {
  const detected = detectScript(text);
  return detected !== "unknown" && detected === targetScript(language);
}

/** English prompt name for a target language, used to build the translation instruction. */
export function targetEnglishName(language: TargetLanguage): string {
  return TARGET_LANGUAGES.find((item) => item.value === language)?.englishName ?? "Simplified Chinese";
}

/** Human label for a target language, used in UI hints. */
export function targetLabel(language: TargetLanguage): string {
  return TARGET_LANGUAGES.find((item) => item.value === language)?.label ?? "简体中文";
}

/** Guard used at the settings boundary to reject stale/corrupt stored values. */
export function normalizeTargetLanguage(value: unknown): TargetLanguage {
  return typeof value === "string" && TARGET_LANGUAGES.some((item) => item.value === value)
    ? (value as TargetLanguage)
    : DEFAULT_TARGET_LANGUAGE;
}
