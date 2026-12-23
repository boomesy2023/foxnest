import { describe, expect, it } from "vitest";
import { resolveReadingShortcut } from "./useReadingShortcuts";

const key = (value: string, extra: Partial<Parameters<typeof resolveReadingShortcut>[0]> = {}) => ({
  key: value,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  repeat: false,
  defaultPrevented: false,
  ...extra,
});

const context = {
  enabled: true,
  modalOpen: false,
  immersive: false,
};

describe("resolveReadingShortcut", () => {
  it("maps j/k/u to next/previous/back", () => {
    expect(resolveReadingShortcut(key("j"), context, false)).toBe("next");
    expect(resolveReadingShortcut(key("k"), context, false)).toBe("prev");
    expect(resolveReadingShortcut(key("u"), context, false)).toBe("back");
    expect(resolveReadingShortcut(key("J"), context, false)).toBe("next");
  });

  it("ignores unrelated keys", () => {
    expect(resolveReadingShortcut(key("x"), context, false)).toBeNull();
    expect(resolveReadingShortcut(key("ArrowDown"), context, false)).toBeNull();
  });

  it("stays disabled when not on desktop, a modal is open, or immersion is active", () => {
    expect(resolveReadingShortcut(key("j"), { ...context, enabled: false }, false)).toBeNull();
    expect(resolveReadingShortcut(key("j"), { ...context, modalOpen: true }, false)).toBeNull();
    expect(resolveReadingShortcut(key("u"), { ...context, immersive: true }, false)).toBeNull();
  });

  it("ignores editable targets, modifier keys, repeats and handled events", () => {
    expect(resolveReadingShortcut(key("j"), context, true)).toBeNull();
    expect(resolveReadingShortcut(key("j", { metaKey: true }), context, false)).toBeNull();
    expect(resolveReadingShortcut(key("j", { ctrlKey: true }), context, false)).toBeNull();
    expect(resolveReadingShortcut(key("j", { altKey: true }), context, false)).toBeNull();
    expect(resolveReadingShortcut(key("j", { repeat: true }), context, false)).toBeNull();
    expect(resolveReadingShortcut(key("j", { defaultPrevented: true }), context, false)).toBeNull();
  });
});
