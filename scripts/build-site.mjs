#!/usr/bin/env node
/**
 * Build the static distribution site (download / privacy landing page).
 *
 * The site no longer serves the React web app; it only hosts the Android
 * update manifest, signed APKs, recommended feeds list, privacy notice and
 * this landing page. Everything is derived from the published manifest so
 * version numbers, download links and notes cannot drift out of sync.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const distDir = join(root, "dist");
const manifestPath = join(publicDir, "updates", "android-arm64.json");
const templatePath = join(root, "site", "index.html");
const feedsPath = join(root, "src", "data", "recommendedFeeds.json");

if (!existsSync(manifestPath)) {
  throw new Error(`Missing Android update manifest: ${manifestPath}`);
}
if (!existsSync(templatePath)) {
  throw new Error(`Missing site template: ${templatePath}`);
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

// Preserve the sharecode query on same-origin links (privacy.html), because the
// hosting gateway requires it for access.
const shareCode = new URL(manifest.url).searchParams.get("sharecode");
const privacyUrl = `/privacy.html${shareCode ? `?sharecode=${encodeURIComponent(shareCode)}` : ""}`;
const releasesUrl = "https://github.com/boomesy2023/foxnest/releases/latest";

const escapeHtml = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const replacements = {
  ANDROID_URL: escapeHtml(manifest.url),
  ANDROID_VERSION: escapeHtml(manifest.version),
  ANDROID_SIZE_MB: (Number(manifest.size) / 1048576).toFixed(1),
  PRIVACY_URL: escapeHtml(privacyUrl),
  RELEASES_URL: releasesUrl,
  RELEASE_NOTES: escapeHtml(manifest.notes),
};

let html = readFileSync(templatePath, "utf8");
for (const [key, value] of Object.entries(replacements)) {
  const token = `{{${key}}}`;
  if (!html.includes(token)) throw new Error(`Site template is missing placeholder ${token}`);
  html = html.replaceAll(token, value);
}
if (/\{\{[A-Z_]+\}\}/.test(html)) {
  throw new Error("Site template contains unreplaced placeholders");
}

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });
cpSync(publicDir, distDir, { recursive: true });
cpSync(feedsPath, join(distDir, "recommendedFeeds.json"));
writeFileSync(join(distDir, "index.html"), html, "utf8");

console.log(
  `Static site built: v${manifest.version} (${apkFileName}, ${replacements.ANDROID_SIZE_MB} MB)`,
);
