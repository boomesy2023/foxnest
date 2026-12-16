import { describe, expect, it } from "vitest";
import { sanitizeHtml } from "./fullTextService";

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
});
