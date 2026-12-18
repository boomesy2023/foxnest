/**
 * Branded share-card rendering, entirely on a 2D canvas (no DOM-to-image lib).
 *
 * Produces a portrait PNG data URL containing the article title, a short
 * excerpt, the Foxnest brand, and a QR code pointing at the current Android
 * APK download. The download URL is read from the published update manifest so
 * it always tracks the latest release; a bundled constant is the fallback.
 *
 * Four built-in themes share the same layout with distinct palettes and a few
 * local layout switches (card presence, accent band, QR size). The QR itself is
 * always drawn dark-on-white regardless of theme, so it stays scannable.
 */

import { encodeQrCode } from "../../lib/qrcode";
import { fetchUrl } from "../../lib/db";
import { isShareCardStyle, type ShareCardStyle } from "../../types";

export const APP_SITE_URL = "https://foxnest-reader.app.workbuddy.host/?sharecode=J47IRRWZLB";
const UPDATE_MANIFEST_URL = "https://foxnest-reader.app.workbuddy.host/updates/android-arm64.json?sharecode=J47IRRWZLB";
const FALLBACK_APK_URL =
  "https://foxnest-reader.app.workbuddy.host/downloads/foxnest-0.1.21-android-arm64.apk?sharecode=J47IRRWZLB";

const CARD_W = 750;
const CARD_H = 960;
const PAD = 56;

export type { ShareCardStyle } from "../../types";

export interface ShareCardTheme {
  background: string;
  accent: string;
  accentText: string;
  /** null = no article card (title/summary sit directly on the background). */
  cardFill: string | null;
  cardBorder: string | null;
  title: string;
  summary: string;
  muted: string;
  logoText: string;
  /** null = QR drawn without a backing panel. */
  qrPanelFill: string | null;
  qrDark: string;
  cta: string;
  ctaSub: string;
  showAccentBand: boolean;
  qrSize: number;
}

export const SHARE_CARD_THEMES: Record<ShareCardStyle, ShareCardTheme> = {
  classic: {
    background: "#F7F7FB",
    accent: "#5B5BD6",
    accentText: "#FFFFFF",
    cardFill: "#FFFFFF",
    cardBorder: null,
    title: "#1B1D24",
    summary: "#5A5D69",
    muted: "#9A9DAA",
    logoText: "#1B1D24",
    qrPanelFill: "#FFFFFF",
    qrDark: "#111318",
    cta: "#1B1D24",
    ctaSub: "#8A8D99",
    showAccentBand: true,
    qrSize: 132,
  },
  night: {
    background: "#14161C",
    accent: "#E08A5F",
    accentText: "#14161C",
    cardFill: "#1E2129",
    cardBorder: "#2E323C",
    title: "#F0F0EC",
    summary: "#B8BAC2",
    muted: "#7E828E",
    logoText: "#F0F0EC",
    qrPanelFill: "#1E2129",
    qrDark: "#111318",
    cta: "#F0F0EC",
    ctaSub: "#9A9EA8",
    showAccentBand: true,
    qrSize: 132,
  },
  paper: {
    background: "#EFE8D8",
    accent: "#A8623C",
    accentText: "#FFF8EC",
    cardFill: "#FBF6EA",
    cardBorder: "#DCD0B8",
    title: "#2E251B",
    summary: "#6B5B48",
    muted: "#A08E75",
    logoText: "#2E251B",
    qrPanelFill: "#FBF6EA",
    qrDark: "#201A12",
    cta: "#2E251B",
    ctaSub: "#8A765E",
    showAccentBand: true,
    qrSize: 132,
  },
  minimal: {
    background: "#FFFFFF",
    accent: "#2B2B2B",
    accentText: "#FFFFFF",
    cardFill: null,
    cardBorder: null,
    title: "#111111",
    summary: "#555555",
    muted: "#999999",
    logoText: "#111111",
    qrPanelFill: null,
    qrDark: "#111111",
    cta: "#111111",
    ctaSub: "#888888",
    showAccentBand: false,
    qrSize: 112,
  },
};

/** Style metadata for the preview toggle UI (order matters). */
export const SHARE_CARD_STYLE_LIST: { id: ShareCardStyle; label: string; swatch: [string, string, string] }[] = [
  { id: "classic", label: "经典白", swatch: ["#F7F7FB", "#FFFFFF", "#5B5BD6"] },
  { id: "night", label: "墨夜", swatch: ["#14161C", "#1E2129", "#E08A5F"] },
  { id: "paper", label: "暖米纸张", swatch: ["#EFE8D8", "#FBF6EA", "#A8623C"] },
  { id: "minimal", label: "极简留白", swatch: ["#FFFFFF", "#F2F2F2", "#2B2B2B"] },
];

export { isShareCardStyle };

export interface ShareCardData {
  title: string;
  summary: string;
  siteName: string;
}

/** Resolve the current Android APK URL from the live manifest, with a safe fallback. */
export async function resolveApkDownloadUrl(): Promise<string> {
  try {
    const res = await fetchUrl(UPDATE_MANIFEST_URL, undefined, 8);
    if (res.status >= 200 && res.status < 300) {
      const parsed = JSON.parse(res.body) as { url?: unknown };
      if (typeof parsed.url === "string" && parsed.url.startsWith("https://")) return parsed.url;
    }
  } catch {
    // Offline or manifest unavailable — fall through to bundled URL.
  }
  return FALLBACK_APK_URL;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const ch of Array.from(text)) {
    if (ch === "\n") {
      lines.push(current);
      current = "";
      if (lines.length >= maxLines) break;
      continue;
    }
    const candidate = current + ch;
    if (ctx.measureText(candidate).width > maxWidth && current) {
      lines.push(current);
      current = ch;
      if (lines.length >= maxLines) break;
    } else {
      current = candidate;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  if (lines.length === maxLines && Array.from(text).length > lines.join("").length) {
    // Ellipsize the last line.
    let last = lines[maxLines - 1];
    while (last && ctx.measureText(last + "…").width > maxWidth) last = last.slice(0, -1);
    lines[maxLines - 1] = last + "…";
  }
  return lines;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawQr(
  ctx: CanvasRenderingContext2D,
  qr: ReturnType<typeof encodeQrCode>,
  x: number,
  y: number,
  box: number,
  dark: string,
): void {
  const quiet = 2;
  const total = qr.size + quiet * 2;
  const cell = box / total;
  ctx.fillStyle = "#FFFFFF"; // always white for reliable scanning, in every theme
  ctx.fillRect(x, y, box, box);
  ctx.fillStyle = dark;
  for (let row = 0; row < qr.size; row++) {
    for (let col = 0; col < qr.size; col++) {
      if (qr.modules[row * qr.size + col]) {
        ctx.fillRect(x + (col + quiet) * cell, y + (row + quiet) * cell, Math.ceil(cell), Math.ceil(cell));
      }
    }
  }
}

/** Render the share card and return a PNG data URL. */
export async function renderShareCard(data: ShareCardData, style: ShareCardStyle = "classic"): Promise<string> {
  const t = SHARE_CARD_THEMES[style] ?? SHARE_CARD_THEMES.classic;
  // QR target is resolved first so the card always carries a real download link.
  const downloadUrl = await resolveApkDownloadUrl();
  const qr = encodeQrCode(downloadUrl, "M");

  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.textBaseline = "middle";

  // Background
  ctx.fillStyle = t.background;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // Top accent band
  if (t.showAccentBand) {
    ctx.fillStyle = t.accent;
    ctx.fillRect(0, 0, CARD_W, 12);
  }

  // Brand row
  ctx.fillStyle = t.accent;
  roundRect(ctx, PAD, 56, 64, 64, 16);
  ctx.fill();
  ctx.fillStyle = t.accentText;
  ctx.font = "500 34px system-ui, -apple-system, sans-serif";
  ctx.fillText("F", PAD + 22, 90);
  ctx.fillStyle = t.logoText;
  ctx.font = "500 32px system-ui, -apple-system, sans-serif";
  ctx.fillText("Foxnest 阅读器", PAD + 88, 90);
  ctx.fillStyle = t.muted;
  ctx.font = "400 20px system-ui, -apple-system, sans-serif";
  ctx.fillText("本地优先 · RSS 与播客", PAD + 88, 122);

  // Article card — the focal point of the card.
  const cardY = 160;
  const cardH = 520;
  if (t.cardFill) {
    ctx.fillStyle = t.cardFill;
    roundRect(ctx, PAD, cardY, CARD_W - PAD * 2, cardH, 24);
    ctx.fill();
    if (t.cardBorder) {
      ctx.strokeStyle = t.cardBorder;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  ctx.fillStyle = t.accent;
  ctx.font = "500 20px system-ui, -apple-system, sans-serif";
  ctx.fillText("正在读", PAD + 36, cardY + 48);

  ctx.fillStyle = t.title;
  ctx.font = "500 40px system-ui, -apple-system, sans-serif";
  const titleLines = wrapText(ctx, data.title || "一篇文章", CARD_W - PAD * 2 - 72, 4);
  titleLines.forEach((line, i) => ctx.fillText(line, PAD + 36, cardY + 112 + i * 56));

  const summaryTop = cardY + 112 + titleLines.length * 56 + 12;
  if (summaryTop < cardY + cardH - 60 && data.summary) {
    ctx.fillStyle = t.summary;
    ctx.font = "400 25px system-ui, -apple-system, sans-serif";
    const summaryLines = wrapText(ctx, data.summary, CARD_W - PAD * 2 - 72, 4);
    summaryLines.forEach((line, i) => ctx.fillText(line, PAD + 36, summaryTop + i * 40));
  }

  if (data.siteName) {
    ctx.fillStyle = t.muted;
    ctx.font = "400 20px system-ui, -apple-system, sans-serif";
    ctx.fillText(data.siteName, PAD + 36, cardY + cardH - 40);
  }

  // QR panel — kept small; the article is what people share, the code is just an entry point.
  const qrBox = t.qrSize;
  const qrX = PAD;
  const qrY = 726;
  if (t.qrPanelFill) {
    ctx.fillStyle = t.qrPanelFill;
    roundRect(ctx, qrX - 14, qrY - 14, qrBox + 28, qrBox + 28, 16);
    ctx.fill();
  }
  drawQr(ctx, qr, qrX, qrY, qrBox, t.qrDark);

  // CTA beside the QR code.
  const ctaX = qrX + qrBox + 40;
  ctx.textAlign = "left";
  ctx.fillStyle = t.cta;
  ctx.font = "500 34px system-ui, -apple-system, sans-serif";
  ctx.fillText("扫码下载 Foxnest", ctaX, qrY + 48);
  ctx.fillStyle = t.ctaSub;
  ctx.font = "400 21px system-ui, -apple-system, sans-serif";
  ctx.fillText("Android · 本地优先的 RSS 与播客", ctaX, qrY + 88);
  ctx.fillStyle = t.accent;
  ctx.font = "500 21px system-ui, -apple-system, sans-serif";
  ctx.fillText("你的阅读，只属于你", ctaX, qrY + 122);

  return canvas.toDataURL("image/png");
}
