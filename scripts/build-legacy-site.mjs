#!/usr/bin/env node
/**
 * Turn the primary dist/ into the legacy WorkBuddy-hosted site.
 *
 * Installed 0.1.29 clients still validate the APK host against
 * foxnest.app.workbuddy.host. This build keeps that endpoint serving the 0.1.30
 * manifest + APK so those clients can upgrade to 0.1.30, while redirecting all
 * page visits to the new canonical site foxnest.ifox.dev.
 *
 * Run only after deploying the primary dist/ to Cloudflare Pages, then deploy
 * this transformed dist/ to the legacy host and rebuild pnpm build:site.
 */
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = join(root, "dist");
const publicDownloads = join(root, "public", "downloads");
const legacyOrigin = "https://foxnest.app.workbuddy.host";
const shareCode = "J47IRRWZLB";
const primaryOrigin = "https://foxnest.ifox.dev";

const manifestPath = join(distDir, "updates", "android-arm64.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const apkName = manifest.url.split("/").pop();
manifest.url = `${legacyOrigin}/downloads/${apkName}?sharecode=${shareCode}`;
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

const redirect = (target, lang) => `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta http-equiv="refresh" content="0; url=${target}" />
    <title>Foxnest 已迁移至 ${primaryOrigin}</title>
  </head>
  <body>
    <p>Foxnest 官网已迁移至 <a href="${target}">${target}</a></p>
    <script>location.replace(${JSON.stringify(target)});</script>
  </body>
</html>
`;

for (const [file, lang] of [
  ["index.html", "zh-CN"],
  ["index.en.html", "en"],
  ["privacy.html", "zh-CN"],
  ["privacy.en.html", "en"],
]) {
  writeFileSync(join(distDir, file), redirect(`${primaryOrigin}/${file}`, lang));
}

// Keep older APKs reachable for shared direct links and previous-version clients.
for (const file of readdirSync(publicDownloads)) {
  if (!/^foxnest-\d+\.\d+\.\d+-android-arm64\.apk(\.sig)?$/.test(file)) continue;
  const src = join(publicDownloads, file);
  if (existsSync(src)) copyFileSync(src, join(distDir, "downloads", file));
}

console.log(`legacy site built: ${manifest.version}/${manifest.versionCode} -> ${primaryOrigin}`);
