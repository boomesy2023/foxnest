import { describe, expect, it, vi } from "vitest";
import type { Article } from "../../types";

const WAF_CHALLENGE_HTML = `<html><head><script type="application/json" id="__waf_verification_challenge">{}</script></head>
  <body><span>火山引擎</span><span>正在进行安全检测...</span></body></html>`;

vi.mock("../../lib/db", () => ({
  isTauri: () => true,
  getDb: vi.fn(),
  fetchUrl: vi.fn(async () => ({ status: 200, body: WAF_CHALLENGE_HTML })),
}));

import { classifyFullTextError, detectAntiBotPage, fetchFullText, sanitizeHtml } from "./fullTextService";

describe("sanitizeHtml", () => {
  it("strips scripts, inline handlers and dangerous tags", () => {
    const raw = `<p>正文<script>alert(1)</script></p>
      <img src="https://x.example.com/a.png" onerror="alert(1)" />
      <iframe src="https://evil.example.com"></iframe>`;
    const out = sanitizeHtml(raw, "https://article.example.com/post");
    expect(out).not.toContain("<script");
    expect(out).not.toContain("onerror");
    expect(out).not.toContain("<iframe");
    expect(out).toContain("正文");
  });

  it("resolves relative links and images against the base URL", () => {
    const raw = `<p><a href="/rel">链接</a><img src="img.png" /></p>`;
    const out = sanitizeHtml(raw, "https://article.example.com/post/index.html");
    expect(out).toContain('href="https://article.example.com/rel"');
    expect(out).toContain('src="https://article.example.com/post/img.png"');
  });

  it("adds lazy loading to images", () => {
    const raw = `<img src="https://x.example.com/a.png" />`;
    const out = sanitizeHtml(raw, "https://article.example.com/");
    expect(out).toContain("img");
    expect(out).toContain('loading="lazy"');
  });

  it("adds safe rel to links", () => {
    const raw = `<a href="https://y.example.com">外链</a>`;
    const out = sanitizeHtml(raw, "https://article.example.com/");
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it("removes javascript URLs in a second pass", () => {
    const raw = `<a href="javascript:alert(1)">危险</a><img src="javascript:alert(1)" />`;
    const out = sanitizeHtml(raw, "https://article.example.com/");
    expect(out).not.toContain("javascript:");
    expect(out).toContain("危险");
  });

  it("truncates very large output to the size cap", () => {
    const raw = `<p>${"x".repeat(300100)}</p>`;
    const out = sanitizeHtml(raw, "https://article.example.com/");
    expect(out.length).toBeLessThanOrEqual(300000);
  });

  it("removes WeChat QR share panels while keeping article body", () => {
    const raw = `<div><div>
      <div><p><span>2026-12-25 16:23</span><span>分享至</span></p>
        <div><p><img src="https://gateway.36kr.com/api/mis/sns/share/qrCodeUrl?partner_id=web" alt="36氪" />
        打开微信“扫一扫”，打开网页后点击屏幕右上角分享按钮</p></div></div>
      <div><pre>36氪获悉，近日，工业和信息化部监测发现存在安全漏洞。</pre></div>
    </div></div>`;
    const out = sanitizeHtml(raw, "https://36kr.com/newsflashes/4127375580191237");
    expect(out).not.toContain("分享至");
    expect(out).not.toContain("扫一扫");
    expect(out).not.toContain("qrCodeUrl");
    expect(out).toContain("36氪获悉，近日，工业和信息化部监测发现存在安全漏洞。");
  });

  it("cleans the real 36kr newsflash HTML captured from Readability", () => {
    const raw = `<div id="readability-page-1" class="page"><div><div><div><p><span>2026-12-25 16:23</span><span>分享至</span></p><div><p><img src="https://gateway.36kr.com/api/mis/sns/share/qrCodeUrl?partner_id=web&amp;param.siteId=1&amp;param.platformId=2&amp;param.url=https://36kr.com/newsflashes/4127375580191237" alt="36氪" loading="lazy">打开微信“扫一扫”，打开网页后点击屏幕右上角分享按钮</p></div></div><div><pre>36氪获悉，近日，工业和信息化部网络安全威胁和漏洞信息共享平台（NVDB）监测发现，Apache Traffic Server存在5个超高危安全漏洞，危害严重。</pre></div></div></div></div>`;
    const out = sanitizeHtml(raw, "https://36kr.com/newsflashes/4127375580191237?f=rss");
    expect(out).not.toContain("分享至");
    expect(out).not.toContain("扫一扫");
    expect(out).not.toContain("qrCodeUrl");
    expect(out).toContain("36氪获悉，近日，工业和信息化部网络安全威胁和漏洞信息共享平台（NVDB）监测发现");
  });

  it("does not strip ordinary paragraphs mentioning sharing", () => {
    const raw = `<p>这篇文章讨论了如何分享至社交平台，以及二维码在营销中的作用。</p>`;
    const out = sanitizeHtml(raw, "https://article.example.com/");
    expect(out).toContain("这篇文章讨论了如何分享至社交平台");
  });
});

describe("detectAntiBotPage", () => {
  it("recognizes Cloudflare challenge pages", () => {
    expect(detectAntiBotPage("<html><head><title>Just a moment...</title><script src='/cdn-cgi/challenge-platform/x.js'></script></head></html>")).toBe(true);
  });

  it("recognizes Volcengine WAF challenge pages", () => {
    expect(detectAntiBotPage(WAF_CHALLENGE_HTML)).toBe(true);
  });

  it("does not flag ordinary articles", () => {
    expect(detectAntiBotPage("<html><head><title>一篇文章</title></head><body><p>正文</p></body></html>")).toBe(false);
  });
});

describe("fetchFullText", () => {
  const article = (contentHtml: string) => ({
    id: "a1",
    link: "https://36kr.com/p/123?f=rss",
    content: "订阅源正文",
    contentHtml,
  }) as Article;

  it("reports anti-bot when the source page is blocked and no RSS fallback exists", async () => {
    const result = await fetchFullText(article(""));
    expect(result.status).toBe("error");
    expect(result.error?.code).toBe("anti-bot");
    expect(result.error?.hint).toContain("查看原文");
  });

  it("falls back to RSS full content when the original page is blocked", async () => {
    const html = `<div class="feed-full-content"><p>${"订阅源提供的完整正文内容。".repeat(12)}</p></div>`;
    const result = await fetchFullText(article(html));
    expect(result.status).toBe("ok");
    expect(result.source).toBe("rss");
    expect(result.text).toContain("订阅源提供的完整正文内容");
  });
});

describe("classifyFullTextError", () => {
  it("classifies timeouts as retryable", () => {
    const info = classifyFullTextError(new Error("request timed out"));
    expect(info.code).toBe("timeout");
    expect(info.retryable).toBe(true);
    expect(info.message).toContain("超时");
  });

  it("classifies anti-bot responses with actionable guidance", () => {
    const info = classifyFullTextError("HTTP 403", 403);
    expect(info.code).toBe("anti-bot");
    expect(info.hint).toContain("查看原文");
    expect(info.retryable).toBe(true);
  });

  it("distinguishes permanent and transient HTTP errors", () => {
    expect(classifyFullTextError("HTTP 404", 404)).toMatchObject({ code: "http-error", retryable: false });
    expect(classifyFullTextError("HTTP 502", 502)).toMatchObject({ code: "http-error", retryable: true });
  });

  it("classifies network and size errors", () => {
    expect(classifyFullTextError("failed to resolve host").code).toBe("network");
    expect(classifyFullTextError("response body exceeds 8388608 bytes").code).toBe("too-large");
  });
});
