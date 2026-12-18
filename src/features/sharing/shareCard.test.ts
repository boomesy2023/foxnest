import { afterEach, describe, expect, it, vi } from "vitest";

// No network in tests: force the manifest fetch to fail so the bundled APK URL is used.
vi.mock("../../lib/db", () => ({
  fetchUrl: () => Promise.reject(new Error("no net in tests")),
}));

import {
  isShareCardStyle,
  renderShareCard,
  SHARE_CARD_STYLE_LIST,
  SHARE_CARD_THEMES,
} from "./shareCard";

/**
 * jsdom has no real canvas, so we install a recording 2D context that captures
 * fillStyle assignments and fillText calls. That is enough to assert each theme
 * actually drives the rendering with its own palette.
 */
function installCanvasMock() {
  const fills: string[] = [];
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    fillRect: vi.fn(),
    stroke: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    measureText: (s: string) => ({ width: s.length * 12 }),
    fillText: vi.fn(),
  };
  // Record every distinct fillStyle value as it is assigned.
  let current = "";
  Object.defineProperty(ctx, "fillStyle", {
    get: () => current,
    set: (v: string) => {
      current = v;
      fills.push(v);
    },
  });
  const toDataUrl = vi.fn(() => "data:image/png;base64,AAAA");
  vi.stubGlobal("document", {
    createElement: () => ({ width: 0, height: 0, getContext: () => ctx, toDataURL: toDataUrl }),
  });
  return { fills, ctx, toDataUrl };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const DATA = { title: "测试文章标题", summary: "这是一段摘要。", siteName: "example.com" };

describe("isShareCardStyle", () => {
  it("accepts the four known styles and rejects anything else", () => {
    expect(SHARE_CARD_STYLE_LIST.map((s) => s.id)).toEqual(["classic", "night", "paper", "minimal"]);
    for (const { id } of SHARE_CARD_STYLE_LIST) expect(isShareCardStyle(id)).toBe(true);
    expect(isShareCardStyle("unknown")).toBe(false);
    expect(isShareCardStyle(undefined)).toBe(false);
  });
});

describe("theme palettes", () => {
  it("gives every style a complete, distinct palette", () => {
    const backgrounds = SHARE_CARD_STYLE_LIST.map(({ id }) => SHARE_CARD_THEMES[id].background);
    expect(new Set(backgrounds).size).toBe(SHARE_CARD_STYLE_LIST.length);
    for (const { id } of SHARE_CARD_STYLE_LIST) {
      const t = SHARE_CARD_THEMES[id];
      expect(t.accent).toBeTruthy();
      expect(t.title).toBeTruthy();
      expect(t.qrDark).toBeTruthy();
      expect(t.qrSize).toBeGreaterThan(0);
    }
  });

  it("only the minimal style drops the article card and accent band", () => {
    expect(SHARE_CARD_THEMES.minimal.cardFill).toBeNull();
    expect(SHARE_CARD_THEMES.minimal.showAccentBand).toBe(false);
    for (const id of ["classic", "night", "paper"] as const) {
      expect(SHARE_CARD_THEMES[id].cardFill).toBeTruthy();
      expect(SHARE_CARD_THEMES[id].showAccentBand).toBe(true);
    }
  });
});

describe("renderShareCard", () => {
  it("defaults to the classic palette", async () => {
    const { fills } = installCanvasMock();
    await renderShareCard(DATA);
    expect(fills).toContain(SHARE_CARD_THEMES.classic.background);
    expect(fills).toContain(SHARE_CARD_THEMES.classic.accent);
  });

  it("applies each theme's own background color", async () => {
    for (const { id } of SHARE_CARD_STYLE_LIST) {
      const { fills } = installCanvasMock();
      await renderShareCard(DATA, id);
      expect(fills).toContain(SHARE_CARD_THEMES[id].background);
      expect(fills).toContain(SHARE_CARD_THEMES[id].accent);
    }
  });

  it("draws the QR dark-on-white in every theme for scannability", async () => {
    for (const { id } of SHARE_CARD_STYLE_LIST) {
      const { fills } = installCanvasMock();
      await renderShareCard(DATA, id);
      expect(fills).toContain("#FFFFFF"); // QR backdrop
      expect(fills).toContain(SHARE_CARD_THEMES[id].qrDark);
    }
  });
});
