import { describe, expect, it } from "vitest";
import { encodeQrCode } from "./qrcode";

const URL_SAMPLE =
  "https://foxnest-reader.app.workbuddy.host/downloads/foxnest-0.1.21-android-arm64.apk?sharecode=J47IRRWZLB";

describe("encodeQrCode", () => {
  it("produces a square matrix whose size matches the version", () => {
    for (const text of ["HELLO", URL_SAMPLE, "https://example.com/a/b/c?x=1&y=2"]) {
      const qr = encodeQrCode(text);
      expect(qr.modules.length).toBe(qr.size * qr.size);
      expect(qr.size).toBe(qr.version * 4 + 17);
      expect(qr.ecc).toBe("M");
    }
  });

  it("places the three finder patterns at the expected corners", () => {
    const { modules, size } = encodeQrCode(URL_SAMPLE);
    const dark = (x: number, y: number) => modules[y * size + x];
    // Center of each finder is dark; the ring at distance 2 is light; distance 3 dark.
    const checkFinder = (cx: number, cy: number) => {
      expect(dark(cx, cy)).toBe(true);
      expect(dark(cx - 2, cy)).toBe(false);
      expect(dark(cx + 2, cy)).toBe(false);
      expect(dark(cx - 3, cy)).toBe(true);
      // separators around top-left finder are light
    };
    checkFinder(3, 3);
    checkFinder(size - 4, 3);
    checkFinder(3, size - 4);
  });

  it("keeps the timing patterns alternating", () => {
    const { modules, size } = encodeQrCode(URL_SAMPLE);
    for (let i = 8; i < size - 8; i++) {
      expect(modules[6 * size + i]).toBe(i % 2 === 0);
      expect(modules[i * size + 6]).toBe(i % 2 === 0);
    }
  });

  it("sets the permanent dark module", () => {
    const { modules, size } = encodeQrCode(URL_SAMPLE);
    expect(modules[(size - 8) * size + 8]).toBe(true);
  });

  it("selects a larger version for a longer payload", () => {
    const short = encodeQrCode("hi");
    const long = encodeQrCode(URL_SAMPLE);
    expect(long.version).toBeGreaterThan(short.version);
  });

  it("handles multibyte UTF-8 text", () => {
    const qr = encodeQrCode("扫码下载 Foxnest 阅读器 https://foxnest-reader.app");
    expect(qr.modules.length).toBe(qr.size * qr.size);
  });

  it("is deterministic", () => {
    const a = encodeQrCode(URL_SAMPLE);
    const b = encodeQrCode(URL_SAMPLE);
    expect(a.modules).toEqual(b.modules);
  });

  it("supports other ECC levels and grows capacity accordingly", () => {
    const l = encodeQrCode(URL_SAMPLE, "L");
    const h = encodeQrCode(URL_SAMPLE, "H");
    expect(l.ecc).toBe("L");
    expect(h.ecc).toBe("H");
    expect(h.version).toBeGreaterThanOrEqual(l.version);
  });

  it("throws for an oversized payload", () => {
    expect(() => encodeQrCode("x".repeat(5000))).toThrow();
  });
});
