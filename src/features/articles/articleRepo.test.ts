import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  select: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../lib/db", () => ({
  getDb: vi.fn().mockResolvedValue({ select: mocks.select }),
}));

import { listArticles } from "./articleRepo";

describe("listArticles lightweight projection", () => {
  beforeEach(() => mocks.select.mockClear());

  it("omits heavy body and AI summary columns while keeping the full-text timestamp", async () => {
    await listArticles();
    const sql = mocks.select.mock.calls[0][0] as string;
    expect(sql).not.toMatch(/\ba\.(content_html|full_content|full_content_html|ai_summary|ai_summary_style|ai_summary_model)\b/);
    expect(sql).toContain("a.full_content_fetched_at");
    expect(sql).toContain("a.summary");
    expect(sql).toContain("a.content,");
    expect(sql).toContain("LIMIT ?");
  });
});
