import { invoke, isTauri } from "@tauri-apps/api/core";
import { saveImage } from "./share";

export type ImageSaveResult = "saved" | "cancelled" | "failed";

interface AndroidImageBridge {
  saveImageToGallery?: (dataUrl: string, fileName: string) => boolean;
}

function androidBridge(): AndroidImageBridge | undefined {
  return (window as unknown as { foxnestBridge?: AndroidImageBridge }).foxnestBridge;
}

function isAndroid(): boolean {
  return /android/i.test(navigator.userAgent);
}

/** Best-effort file name derived from the image URL or its data MIME type. */
export function imageFileName(src: string): string {
  if (src.startsWith("data:image/")) {
    const match = /^data:image\/([a-z0-9]+)/i.exec(src);
    return `foxnest-image.${match?.[1] ?? "png"}`;
  }
  try {
    const url = new URL(src);
    const base = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    if (base && /^[\w. -]{1,80}$/.test(base) && /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(base)) {
      return base;
    }
  } catch {
    // Fall through to the generic name.
  }
  return "foxnest-image.png";
}

async function fetchAsDataUrl(src: string): Promise<string> {
  if (isTauri()) {
    // Rust fetches the bytes so remote images avoid WebView CORS restrictions.
    return invoke<string>("fetch_image_data_url", { url: src });
  }
  const response = await fetch(src);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(blob);
  });
}

/**
 * Save an article image: Android writes into the media gallery, desktop uses
 * the native save dialog, and the browser downloads the file.
 */
export async function saveImageSource(src: string, defaultName = imageFileName(src)): Promise<ImageSaveResult> {
  try {
    const dataUrl = src.startsWith("data:image/") ? src : await fetchAsDataUrl(src);
    if (isAndroid()) {
      return androidBridge()?.saveImageToGallery?.(dataUrl, defaultName) ? "saved" : "failed";
    }
    return await saveImage(dataUrl, defaultName);
  } catch {
    return "failed";
  }
}
