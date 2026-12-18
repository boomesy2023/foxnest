import { describe, expect, it } from "vitest";
import {
  DEFAULT_TARGET_LANGUAGE,
  detectScript,
  isAlreadyTargetLanguage,
  normalizeTargetLanguage,
  targetEnglishName,
  targetLabel,
  targetScript,
  type TargetLanguage,
} from "./languageDetect";

describe("detectScript", () => {
  it("detects Simplified and Traditional Chinese", () => {
    expect(detectScript("今天天气很好，我们一起去公园散步，然后吃晚饭。")).toBe("zh");
    expect(detectScript("今天天氣很好，我們一起去公園散步，然後吃晚飯。")).toBe("zh");
  });

  it("detects English", () => {
    expect(
      detectScript("The quick brown fox jumps over the lazy dog near the riverbank today."),
    ).toBe("en");
  });

  it("detects Japanese via kana even when it uses many kanji", () => {
    expect(detectScript("今日は良い天気です。私たちは公園へ散歩に行きました。")).toBe("ja");
  });

  it("detects Korean via Hangul", () => {
    expect(detectScript("오늘 날씨가 좋아서 공원에 산책하러 갔습니다.")).toBe("ko");
  });

  it("returns unknown for short or low-signal samples", () => {
    expect(detectScript("hello")).toBe("unknown");
    expect(detectScript("你好")).toBe("unknown");
    expect(detectScript("")).toBe("unknown");
    expect(detectScript("1234567890123456789012")).toBe("unknown");
  });

  it("returns unknown for a balanced Chinese/Latin mix", () => {
    expect(detectScript("hello world 你好世界 testing 测试方法 sample 内容文本")).toBe("unknown");
  });

  it("limits the sample so a long foreign quote cannot flip the result", () => {
    const chinese = "中文内容 ".repeat(400);
    const englishTail = " English quote at the end of a long article.";
    expect(detectScript(chinese + englishTail)).toBe("zh");
  });
});

describe("targetScript", () => {
  it("maps both Chinese variants to the zh script", () => {
    expect(targetScript("zh-CN")).toBe("zh");
    expect(targetScript("zh-TW")).toBe("zh");
  });

  it("maps other languages to their own script", () => {
    const expected: Record<TargetLanguage, string> = {
      "zh-CN": "zh",
      "zh-TW": "zh",
      en: "en",
      ja: "ja",
      ko: "ko",
    };
    for (const [lang, script] of Object.entries(expected)) {
      expect(targetScript(lang as TargetLanguage)).toBe(script);
    }
  });
});

describe("isAlreadyTargetLanguage", () => {
  const chinese = "今天天气很好，我们一起去公园散步然后吃晚饭。";
  const english = "The quick brown fox jumps over the lazy dog near the riverbank today.";

  it("skips Chinese article when target is Simplified Chinese", () => {
    expect(isAlreadyTargetLanguage(chinese, "zh-CN")).toBe(true);
  });

  it("treats Traditional Chinese as Chinese for both Chinese targets", () => {
    const traditional = "今天天氣很好，我們一起去公園散步然後吃晚飯。";
    expect(isAlreadyTargetLanguage(traditional, "zh-CN")).toBe(true);
    expect(isAlreadyTargetLanguage(traditional, "zh-TW")).toBe(true);
  });

  it("does not skip a Chinese article when the target is English", () => {
    expect(isAlreadyTargetLanguage(chinese, "en")).toBe(false);
  });

  it("skips an English article when the target is English", () => {
    expect(isAlreadyTargetLanguage(english, "en")).toBe(true);
  });

  it("does not skip when detection is uncertain", () => {
    expect(isAlreadyTargetLanguage("hello", "en")).toBe(false);
    expect(isAlreadyTargetLanguage("你好", "zh-CN")).toBe(false);
  });
});

describe("target language metadata", () => {
  it("exposes an English name for each prompt target", () => {
    expect(targetEnglishName("zh-CN")).toBe("Simplified Chinese");
    expect(targetEnglishName("zh-TW")).toBe("Traditional Chinese");
    expect(targetEnglishName("en")).toBe("English");
    expect(targetEnglishName("ja")).toBe("Japanese");
    expect(targetEnglishName("ko")).toBe("Korean");
  });

  it("exposes human labels", () => {
    expect(targetLabel("zh-CN")).toBe("简体中文");
    expect(targetLabel("en")).toBe("English");
  });

  it("normalizes stored values with a safe fallback", () => {
    expect(normalizeTargetLanguage("ja")).toBe("ja");
    expect(normalizeTargetLanguage("zh-CN")).toBe("zh-CN");
    expect(normalizeTargetLanguage("klingon")).toBe(DEFAULT_TARGET_LANGUAGE);
    expect(normalizeTargetLanguage(null)).toBe(DEFAULT_TARGET_LANGUAGE);
    expect(normalizeTargetLanguage(undefined)).toBe(DEFAULT_TARGET_LANGUAGE);
    expect(DEFAULT_TARGET_LANGUAGE).toBe("zh-CN");
  });
});
