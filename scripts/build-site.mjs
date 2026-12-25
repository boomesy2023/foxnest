#!/usr/bin/env node
/**
 * Build the static distribution site (download / privacy landing page).
 *
 * The site no longer serves the React web app; it only hosts the Android
 * update manifest, signed APKs, recommended feeds list, privacy notices and
 * the Chinese / English landing pages. Everything is derived from the
 * published manifest so version numbers, download links and notes cannot
 * drift out of sync.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const siteDir = join(root, "site");
const distDir = join(root, "dist");
const manifestPath = join(publicDir, "updates", "android-arm64.json");
const feedsPath = join(root, "src", "data", "recommendedFeeds.json");

if (!existsSync(manifestPath)) {
  throw new Error(`Missing Android update manifest: ${manifestPath}`);
}
if (!existsSync(siteDir)) {
  throw new Error(`Missing site template directory: ${siteDir}`);
}
if (!existsSync(feedsPath)) {
  throw new Error(`Missing recommended feeds list: ${feedsPath}`);
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
for (const key of ["version", "versionCode", "size", "sha256", "signature", "url", "notes"]) {
  if (!manifest[key]) throw new Error(`Android manifest is missing "${key}"`);
}

const apkFileName = manifest.url.split("?")[0].split("/").pop();
const apkPath = join(publicDir, "downloads", apkFileName);
if (!existsSync(apkPath)) {
  throw new Error(`APK referenced by manifest is missing: ${apkPath}`);
}
if (!existsSync(join(publicDir, "downloads", `${apkFileName}.sig`))) {
  throw new Error(`Signature referenced by manifest is missing: ${apkFileName}.sig`);
}

// Preserve the sharecode query on same-origin links, because the hosting
// gateway requires it for access.
const shareCode = new URL(manifest.url).searchParams.get("sharecode");
const query = shareCode ? `?sharecode=${encodeURIComponent(shareCode)}` : "";
const homeUrl = `/${query}`;
const homeEnUrl = `/index.en.html${query}`;
const privacyUrl = `/privacy.html${query}`;
const privacyEnUrl = `/privacy.en.html${query}`;
const releasesUrl = "https://github.com/boomesy2023/foxnest/releases/latest";

const escapeHtml = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const common = {
  ANDROID_URL: escapeHtml(manifest.url),
  ANDROID_VERSION: escapeHtml(manifest.version),
  ANDROID_SIZE_MB: (Number(manifest.size) / 1048576).toFixed(1),
  ANDROID_SHA256: escapeHtml(manifest.sha256),
  RELEASES_URL: releasesUrl,
  RELEASE_NOTES: escapeHtml(manifest.notes),
};

const zh = {
  ...common,
  PRIVACY_URL: privacyUrl,
  HOME_URL: homeUrl,
  ALT_URL: homeEnUrl,
  ALT_LABEL: "English",
  ALT_LANG: "en",
};

const en = {
  ...common,
  PRIVACY_URL: privacyEnUrl,
  HOME_URL: homeEnUrl,
  ALT_URL: homeUrl,
  ALT_LABEL: "中文",
  ALT_LANG: "zh-CN",
};

const pages = [
  ["index.html", "index.html", zh],
  ["index.en.html", "index.en.html", en],
  ["privacy.html", "privacy.html", zh],
  ["privacy.en.html", "privacy.en.html", en],
];

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });
cpSync(publicDir, distDir, { recursive: true });
cpSync(feedsPath, join(distDir, "recommendedFeeds.json"));

for (const [srcName, destName, values] of pages) {
  const src = join(siteDir, srcName);
  if (!existsSync(src)) throw new Error(`Missing site template: ${src}`);
  let html = readFileSync(src, "utf8");
  for (const [key, value] of Object.entries(values)) {
    html = html.replaceAll(`{{${key}}}`, value);
  }
  const unreplaced = html.match(/\{\{[A-Z_]+\}\}/g);
  if (unreplaced) {
    throw new Error(`${srcName} contains unreplaced placeholders: ${unreplaced.join(", ")}`);
  }
  writeFileSync(join(distDir, destName), html, "utf8");
}

console.log(
  `Static site built: v${manifest.version} (${apkFileName}, ${common.ANDROID_SIZE_MB} MB, ${pages.length} pages)`,
);
