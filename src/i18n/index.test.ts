import { afterEach, describe, expect, it } from "vitest";
import { getUILanguage, setUILanguage, t } from "./index";
import { zh } from "./zh";
import { en } from "./en";

describe("i18n", () => {
  afterEach(() => setUILanguage("zh"));

  it("uses Chinese by default", () => {
    setUILanguage("zh");
    expect(getUILanguage()).toBe("zh");
    expect(t("保存")).toBe("保存");
  });

  it("has a non-empty English translation for every key", () => {
    const keys = Object.keys(zh) as Array<keyof typeof zh>;
    expect(keys.length).toBeGreaterThan(500);
    for (const key of keys) {
      expect(en[key]?.trim(), `Missing English for ${key}`).toBeTruthy();
      expect(en[key], `Untranslated English for ${key}`).not.toBe(key);
    }
  });

  it("switches to English and interpolates variables", () => {
    setUILanguage("en");
    expect(t("保存")).toBe("Save");
    expect(t("已更新 {v0} 个订阅源，新增 {v1} 篇文章", { v0: 3, v1: 12 })).toBe(
      "Updated 3 feeds, 12 new articles",
    );
    expect(t("翻译中 {v0}", { v0: "50%" })).toBe("Translating 50%");
  });

  it("keeps missing variables visible as placeholders", () => {
    setUILanguage("en");
    expect(t("翻译中 {v0}")).toBe("Translating {v0}");
  });
});
