import { describe, expect, it } from "vitest";
import { selectReadTargets } from "./batchRead";
import type { Article } from "../../types";

function articles(readFlags: boolean[]): Article[] {
  return readFlags.map((isRead, i) => ({ id: `a${i}`, isRead: isRead ? 1 : 0 }) as Article);
}

describe("selectReadTargets", () => {
  it("all mode returns every unread id and skips already-read", () => {
    const list = articles([false, true, false, false]);
    expect(selectReadTargets(list, { type: "all" })).toEqual(["a0", "a2", "a3"]);
  });

  it("all mode returns empty when nothing is unread", () => {
    expect(selectReadTargets(articles([true, true]), { type: "all" })).toEqual([]);
  });

  it("keepRecent keeps the first N unread and marks the older ones", () => {
    const list = articles([false, false, false, false, false]);
    expect(selectReadTargets(list, { type: "keepRecent", keep: 2 })).toEqual(["a2", "a3", "a4"]);
  });

  it("keepRecent counts only unread articles, ignoring read ones", () => {
    // 倒序列表：[未读 a0(最新), 已读 a1, 未读 a2, 未读 a3, 未读 a4(最旧)]
    const list = articles([false, true, false, false, false]);
    // 保留最近 2 篇未读 = a0, a2；清掉更早的 a3, a4
    expect(selectReadTargets(list, { type: "keepRecent", keep: 2 })).toEqual(["a3", "a4"]);
  });

  it("keepRecent returns empty when unread count is within keep", () => {
    const list = articles([false, false, false]);
    expect(selectReadTargets(list, { type: "keepRecent", keep: 5 })).toEqual([]);
  });

  it("keepRecent with keep 0 behaves like all", () => {
    const list = articles([false, true, false]);
    expect(selectReadTargets(list, { type: "keepRecent", keep: 0 })).toEqual(["a0", "a2"]);
  });
});
