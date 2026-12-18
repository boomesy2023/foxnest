import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../types";
import {
  AlreadyTargetLanguageError,
  splitForTranslation,
  translateFullText,
} from "./translationService";

describe("splitForTranslation", () => {
  it("keeps short paragraphs intact", () => {
    expect(splitForTranslation("one two three\n\nfour five six")).toEqual([
      "one two three\n\nfour five six",
    ]);
  });

  it("splits long text into bounded chunks", () => {
    // The splitter only breaks at sentence/paragraph boundaries, so use real
    // sentences rather than one unbroken token.
    const text = "This is a complete sentence that ends with a period. ".repeat(200);
    const chunks = splitForTranslation(text, 3500);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(3500);
  });
});

describe("full-text skip guard", () => {
  const settingsWithEngine = {
    ...DEFAULT_SETTINGS,
    translationEngine: "openai" as const,
    translationBaseUrl: "https://example.invalid/v1",
    translationModel: "test-model",
  };

  it("skips an article already in the target language without any network call", async () => {
    const chinese = "今天天气很好，我们一起去公园散步，然后吃晚饭。".repeat(5);
    await expect(
      translateFullText(chinese, { ...settingsWithEngine, translationTargetLanguage: "zh-CN" }),
    ).rejects.toBeInstanceOf(AlreadyTargetLanguageError);
  });
});

// Non-skip cases are covered offline in languageDetect.test.ts via
// isAlreadyTargetLanguage; exercising the network path here would be flaky.
