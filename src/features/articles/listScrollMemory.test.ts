import { describe, expect, it } from "vitest";
import { filterScrollKey, getListScroll, setListScroll } from "./listScrollMemory";

describe("filterScrollKey", () => {
  it("isolates each filter type and parameter", () => {
    expect(filterScrollKey({ type: "all" })).toBe("all");
    expect(filterScrollKey({ type: "unread" })).toBe("unread");
    expect(filterScrollKey({ type: "starred" })).toBe("starred");
    expect(filterScrollKey({ type: "continue" })).toBe("continue");
    expect(filterScrollKey({ type: "feed", id: "f1" })).toBe("feed:f1");
    expect(filterScrollKey({ type: "feed", id: "f2" })).toBe("feed:f2");
    expect(filterScrollKey({ type: "folder", name: "科技" })).toBe("folder:科技");
  });
});

describe("list scroll positions", () => {
  it("remembers offsets independently per key and clamps negatives", () => {
    setListScroll("all", 420);
    setListScroll("feed:f1", 88);
    expect(getListScroll("all")).toBe(420);
    expect(getListScroll("feed:f1")).toBe(88);
    expect(getListScroll("unread")).toBe(0);
    setListScroll("all", -10);
    expect(getListScroll("all")).toBe(0);
  });
});
