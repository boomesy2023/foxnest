#!/usr/bin/env node
/**
 * Build the static distribution site (download / privacy landing page).
 *
 * The site no longer serves the React web app; it only hosts the Android
 * update manifest, signed installers for every desktop/mobile platform,
 * recommended feeds list, privacy notices and the Chinese / English landing
 * pages. Everything is derived from the published manifest so version
 * numbers, download links, sizes and checksums cannot drift out of sync.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const siteDir = join(root, "site");
const distDir = join(root, "dist");
const manifestPath = join(publicDir, "updates", "android-arm64.json");
const feedsPath = join(root, "src", "data", "recommendedFeeds.json");
const screenshotsDir = join(root, "docs", "screenshots");

if (!existsSync(manifestPath)) {
  throw new Error(`Missing Android update manifest: ${manifestPath}`);
}
if (!existsSync(siteDir)) {
  throw new Error(`Missing site template directory: ${siteDir}`);
}
if (!existsSync(feedsPath)) {
  throw new Error(`Missing recommended feeds list: ${feedsPath}`);
}
if (!existsSync(screenshotsDir)) {
  throw new Error(`Missing screenshots directory: ${screenshotsDir}`);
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

// The hosted preview gateway requires a sharecode on every same-origin
// request. When building for a standalone domain (--standalone), emit clean
// relative links instead, while leaving the published update manifest in
// public/updates/ untouched so already-installed clients keep updating.
const standalone = process.argv.includes("--standalone");
const shareCode = new URL(manifest.url).searchParams.get("sharecode");
const query = standalone ? "" : shareCode ? `?sharecode=${encodeURIComponent(shareCode)}` : "";
const homeUrl = `/${query}`;
const homeEnUrl = `/index.en.html${query}`;
const proUrl = `/pro.html${query}`;
const proEnUrl = `/pro.en.html${query}`;
const privacyUrl = `/privacy.html${query}`;
const privacyEnUrl = `/privacy.en.html${query}`;
const releasesUrl = "https://github.com/boomesy2023/foxnest/releases/latest";

// Fixed, clean public filenames for desktop installers hosted alongside the APK.
const version = manifest.version;
const desktopFiles = {
  DMG: `foxnest-${version}-universal.dmg`,
  EXE: `foxnest-${version}-x64-setup.exe`,
};
// The portable zip is produced separately on Windows; serve the newest
// available one and label its version honestly when it trails the release.
const portableFiles = readdirSync(join(publicDir, "downloads"))
  .filter((name) => /^foxnest-\d+\.\d+\.\d+-x64-portable\.zip$/.test(name))
  .sort()
  .reverse();
if (portableFiles.length > 0) desktopFiles.PORTABLE = portableFiles[0];
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const mb = (bytes) => (bytes / 1048576).toFixed(1);

const desktopValues = {};
for (const [key, fileName] of Object.entries(desktopFiles)) {
  const path = join(publicDir, "downloads", fileName);
  if (!existsSync(path)) {
    throw new Error(`Desktop installer is missing: ${path}`);
  }
  desktopValues[`${key}_URL`] = `/downloads/${fileName}${query}`;
  desktopValues[`${key}_SIZE_MB`] = mb(readFileSync(path).length);
  desktopValues[`${key}_SHA256`] = sha256(path);
}
const portableVersion = desktopFiles.PORTABLE?.match(/^foxnest-(\d+\.\d+\.\d+)-/)?.[1];
desktopValues.PORTABLE_LABEL = portableVersion === version
  ? `${desktopValues.PORTABLE_SIZE_MB} MB · 免安装`
  : `${desktopValues.PORTABLE_SIZE_MB} MB · 免安装 (v${portableVersion})`;
desktopValues.PORTABLE_LABEL_EN = portableVersion === version
  ? `${desktopValues.PORTABLE_SIZE_MB} MB · Portable`
  : `${desktopValues.PORTABLE_SIZE_MB} MB · Portable (v${portableVersion})`;

const escapeHtml = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const common = {
  VERSION: escapeHtml(version),
  ANDROID_URL: standalone ? `/downloads/${apkFileName}` : escapeHtml(manifest.url),
  ANDROID_SIZE_MB: mb(Number(manifest.size)),
  ANDROID_SHA256: escapeHtml(manifest.sha256),
  RELEASES_URL: releasesUrl,
  RELEASE_NOTES: escapeHtml(manifest.notes),
  ...desktopValues,
};

const zh = {
  ...common,
  PRIVACY_URL: privacyUrl,
  HOME_URL: homeUrl,
  PRO_URL: proUrl,
  ALT_URL: homeEnUrl,
  ALT_LABEL: "English",
  ALT_LANG: "en",
};

const en = {
  ...common,
  PRIVACY_URL: privacyEnUrl,
  HOME_URL: homeEnUrl,
  PRO_URL: proEnUrl,
  ALT_URL: homeUrl,
  ALT_LABEL: "中文",
  ALT_LANG: "zh-CN",
};

const zhPro = {
  ...common,
  PRIVACY_URL: privacyUrl,
  HOME_URL: homeUrl,
  PRO_URL: proUrl,
  ALT_URL: proEnUrl,
  ALT_LABEL: "English",
  ALT_LANG: "en",
};

const enPro = {
  ...common,
  PRIVACY_URL: privacyEnUrl,
  HOME_URL: homeEnUrl,
  PRO_URL: proEnUrl,
  ALT_URL: proUrl,
  ALT_LABEL: "中文",
  ALT_LANG: "zh-CN",
};

const pages = [
  ["index.html", "index.html", zh],
  ["index.en.html", "index.en.html", en],
  ["pro.html", "pro.html", zhPro],
  ["pro.en.html", "pro.en.html", enPro],
  ["privacy.html", "privacy.html", zh],
  ["privacy.en.html", "privacy.en.html", en],
];

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });
cpSync(publicDir, distDir, { recursive: true });
cpSync(feedsPath, join(distDir, "recommendedFeeds.json"));
cpSync(join(siteDir, "styles.css"), join(distDir, "styles.css"));
cpSync(join(siteDir, "appreciate.png"), join(distDir, "appreciate.png"));
cpSync(screenshotsDir, join(distDir, "screenshots"), { recursive: true });

// Merge private Pro artifacts when the local overlay is present. `pro/` is
// gitignored, so public builds remain unaffected when the overlay is absent.
const proDistDir = join(root, "pro", "dist", "pro");
if (existsSync(proDistDir)) {
  cpSync(proDistDir, join(distDir, "pro"), { recursive: true });
  console.log("Merged private Pro distribution into dist/pro");
}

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
  `Static site built: v${version} (${Object.keys(desktopFiles).length} desktop installers + APK, ${pages.length} pages)`,
);
