import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  state: {
    showToast: vi.fn(),
    importBackup: vi.fn().mockResolvedValue(undefined),
    exportFeedsToOpml: vi.fn().mockResolvedValue(""),
    notes: [],
    settings: { retentionDays: 0 },
    setRetentionDays: vi.fn().mockResolvedValue(undefined),
    cleanupArticlesNow: vi.fn().mockResolvedValue(0),
  },
  payload: {
    format: "foxnest-backup",
    version: 1,
    exportedAt: 1,
    feeds: [{ id: "f1" }, { id: "f2" }],
    articles: [{ id: "a1" }],
    notes: [],
    clippings: [{ id: "c1" }],
    settings: {},
  },
  pickBackupFile: vi.fn(),
  parseBackup: vi.fn(),
}));

vi.mock("../../store/useAppStore", () => ({
  useAppStore: (selector: (s: typeof mocks.state) => unknown) => selector(mocks.state),
}));
vi.mock("../settings/backup", () => ({
  pickBackupFile: mocks.pickBackupFile,
  parseBackup: mocks.parseBackup,
  exportBackupJson: vi.fn(),
  saveBackupFile: vi.fn(),
}));
vi.mock("./dashboardRepo", () => ({
  loadDashboardStats: vi.fn().mockResolvedValue(null),
  loadReviewArticles: vi.fn().mockResolvedValue([]),
}));
vi.mock("../articles/retentionRepo", () => ({
  countCleanableArticles: vi.fn().mockResolvedValue(0),
}));
vi.mock("./libraryExport", () => ({ exportLibraryMarkdown: vi.fn().mockResolvedValue("") }));
vi.mock("../feeds/opmlFile", () => ({ saveOpmlFile: vi.fn().mockResolvedValue(false) }));
vi.mock("../notes/noteExport", () => ({ exportNotes: vi.fn().mockResolvedValue("") }));

import { DataDashboard } from "./DataDashboard";

let container: HTMLDivElement;
let root: Root;

function clickButton(text: string) {
  const button = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === text,
  );
  if (!button) throw new Error(`button not found: ${text}`);
  act(() => button.click());
}

describe("DataDashboard backup import preview", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.pickBackupFile.mockResolvedValue({ name: "my-backup.json", text: "payload-text" });
    mocks.parseBackup.mockReturnValue(mocks.payload);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<DataDashboard />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("shows a summary before import and does not write on cancel", async () => {
    await act(async () => clickButton("导入备份"));
    expect(container.textContent).toContain("确认导入「my-backup.json」？");
    expect(container.textContent).toContain("2 个订阅源");
    expect(container.textContent).toContain("1 篇文章");
    expect(mocks.state.importBackup).not.toHaveBeenCalled();

    clickButton("取消");
    expect(mocks.state.importBackup).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("确认导入「my-backup.json」？");
  });

  it("imports only after explicit confirmation", async () => {
    await act(async () => clickButton("导入备份"));
    await act(async () => clickButton("确认导入"));
    expect(mocks.state.importBackup).toHaveBeenCalledTimes(1);
    expect(mocks.state.importBackup).toHaveBeenCalledWith("payload-text");
    expect(container.textContent).not.toContain("确认导入「my-backup.json」？");
  });
});
