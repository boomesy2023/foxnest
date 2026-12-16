import { describe, expect, it } from "vitest";
import { formatClock, formatSize, parseChapterTime } from "./format";

describe("formatClock", () => {
  it("returns 0:00 for missing or non-positive input", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(-5)).toBe("0:00");
    expect(formatClock(Number.NaN)).toBe("0:00");
  });

  it("formats seconds as M:SS", () => {
    expect(formatClock(9)).toBe("0:09");
    expect(formatClock(65)).toBe("1:05");
    expect(formatClock(599)).toBe("9:59");
  });

  it("switches to H:MM:SS past an hour", () => {
    expect(formatClock(3600)).toBe("1:00:00");
    expect(formatClock(3661)).toBe("1:01:01");
  });
});

describe("parseChapterTime", () => {
  it("parses t= prefixed and bare markers", () => {
    expect(parseChapterTime("#t=00:05:18")).toBe(318);
    expect(parseChapterTime("t=5:18")).toBe(318);
    expect(parseChapterTime("05:18")).toBe(318);
  });

  it("rejects malformed input", () => {
    expect(parseChapterTime("abc")).toBeNull();
    expect(parseChapterTime("1:2:3:4")).toBeNull();
    expect(parseChapterTime("-1:00")).toBeNull();
  });
});

describe("formatSize", () => {
  it("returns empty for non-positive input", () => {
    expect(formatSize(0)).toBe("");
    expect(formatSize(-1)).toBe("");
  });

  it("uses KB below 1MB and MB above", () => {
    expect(formatSize(512 * 1024)).toBe("512 KB");
    expect(formatSize(2 * 1024 * 1024)).toBe("2 MB");
  });
});
