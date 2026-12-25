import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Feed } from "../../types";

const state = vi.hoisted(() => ({
  feeds: [
    {
      id: "f1", title: "源一", url: "https://a.example.com/rss", kind: "rss",
      folder: null, apiBase: null, lastFetchedAt: 0, lastError: null,
      collapsedInList: false, createdAt: 1,
    },
    {
      id: "f2", title: "源二", url: "https://b.example.com/rss", kind: "rss",
      folder: null, apiBase: null, lastFetchedAt: 0, lastError: null,
      collapsedInList: false, createdAt: 2,
    },
  ] as Feed[],
  recommendedFeeds: [],
  busy: false,
  refreshingFeedId: null,
  setFeedFolder: vi.fn(),
  setFeedCollapsed: vi.fn(),
  deleteFeed: vi.fn(),
  refreshOne: vi.fn(),
  verifyFeed: vi.fn(),
  addFeed: vi.fn(),
  importFeedsFromOpml: vi.fn(),
  exportFeedsToOpml: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock("../../store/useAppStore", () => ({
  useAppStore: (selector: (s: typeof state) => unknown) => selector(state),
}));
vi.mock("../../lib/db", () => ({ isTauri: () => false }));

import { FeedManager } from "./FeedManager";

let container: HTMLDivElement;
let root: Root;

function buttonByLabel(label: string): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
}

function buttonByText(text: string): HTMLButtonElement | null {
  return Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === text,
  ) ?? null;
}

function click(el: HTMLButtonElement | null) {
  if (!el) throw new Error("button not found");
  act(() => el.click());
}

describe("FeedManager delete confirmation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<FeedManager />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("requires explicit confirmation before deleting a feed", () => {
    click(buttonByLabel("删除 源一"));
    expect(state.deleteFeed).not.toHaveBeenCalled();
    expect(container.textContent).toContain("确认删除？将同时删除该源的文章与笔记，且无法撤销");
    expect(buttonByLabel("确认删除 源一")).not.toBeNull();

    click(buttonByText("取消"));
    expect(state.deleteFeed).not.toHaveBeenCalled();
    expect(buttonByLabel("删除 源一")).not.toBeNull();

    click(buttonByLabel("删除 源一"));
    click(buttonByLabel("确认删除 源一"));
    expect(state.deleteFeed).toHaveBeenCalledTimes(1);
    expect(state.deleteFeed).toHaveBeenCalledWith("f1");
  });

  it("scopes the confirmation to one feed without affecting other rows", () => {
    click(buttonByLabel("删除 源一"));
    expect(buttonByLabel("确认删除 源二")).toBeNull();
    expect(buttonByLabel("删除 源二")).not.toBeNull();

    click(buttonByLabel("删除 源二"));
    expect(buttonByLabel("确认删除 源一")).toBeNull();
    expect(buttonByLabel("确认删除 源二")).not.toBeNull();
    expect(state.deleteFeed).not.toHaveBeenCalled();
  });
});
