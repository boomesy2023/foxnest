import { describe, expect, it } from "vitest";
import { buildPlainShareText, buildSourceShareText } from "./share";

const article = {
  title: "大厂搞AI确实挺费老板",
  text: "字节宣布CEO轮值，第二天阿里就把千问塞进钉钉。",
  url: "https://www.woshipm.com/it/12345.html",
};

describe("buildPlainShareText", () => {
  it("contains only the article's own title, excerpt and link", () => {
    const result = buildPlainShareText(article);
    expect(result).toBe(`${article.title}\n\n${article.text}\n\n${article.url}`);
    expect(result).not.toContain("Foxnest");
  });
});

describe("buildSourceShareText", () => {
  it("carries a visible Foxnest attribution and a download link", () => {
    const result = buildSourceShareText(article);
    expect(result).toContain("来自 Foxnest 阅读器");
    expect(result).toContain("下载 Foxnest：");
    expect(result).toContain("foxnest-reader.app.workbuddy.host");
  });

  it("is clearly different from the plain text", () => {
    expect(buildSourceShareText(article)).not.toBe(buildPlainShareText(article));
  });

  it("places the attribution BEFORE the article URL so chat previews cannot eat it", () => {
    const result = buildSourceShareText(article);
    expect(result.indexOf("来自 Foxnest")).toBeLessThan(result.indexOf(article.url));
    expect(result.indexOf("来自 Foxnest")).toBeLessThan(result.indexOf("下载 Foxnest"));
  });

  it("still produces a sensible text when the excerpt is empty", () => {
    const result = buildSourceShareText({ ...article, text: "" });
    expect(result).toContain("来自 Foxnest 阅读器");
    expect(result).not.toContain("\n\n\n");
  });
});
