#!/usr/bin/env node
// Generate public/updates/android-arm64.json from a signed APK.
// Usage: node scripts/generate-android-manifest.mjs <signed-apk> [--notes "..."]
// Reads the minisign private key from the macOS keychain (ACL already allows
// /usr/bin/security) or from FOXNEST_UPDATER_KEY for non-interactive use.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";

const args = process.argv.slice(2);
const rootIdx = args.indexOf("--root");
const root = resolve(rootIdx >= 0 ? args[rootIdx + 1] : resolve(import.meta.dirname, ".."));
const apkArg = args.find((a) => !a.startsWith("--"));
if (!apkArg) {
  console.error("usage: node scripts/generate-android-manifest.mjs <signed-apk> [--notes ...]");
  process.exit(1);
}
const apk = resolve(apkArg);
if (!existsSync(apk)) {
  console.error(`APK not found: ${apk}`);
  process.exit(1);
}

const notesIdx = args.indexOf("--notes");
const manifestPath = resolve(root, "public/updates/android-arm64.json");
const current = JSON.parse(readFileSync(manifestPath, "utf8"));
const notes = notesIdx >= 0 ? args[notesIdx + 1] : current.notes;
const version = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;

const propsPath = resolve(root, "src-tauri/gen/android/app/tauri.properties");
const props = existsSync(propsPath) ? readFileSync(propsPath, "utf8") : "";
const codeMatch = props.match(/^tauri\.android\.versionCode=(\d+)/m);
const versionCode = codeMatch ? Number(codeMatch[1]) : current.versionCode;

// Cross-check the APK's own version metadata when aapt is available.
const aapt = "/opt/homebrew/share/android-commandlinetools/build-tools/37.0.0/aapt";
if (existsSync(aapt)) {
  const out = spawnSync(aapt, ["dump", "badging", apk], { encoding: "utf8" });
  const line = out.stdout?.match(/^package: .*$/m)?.[0] ?? "";
  const apkCode = line.match(/versionCode='(\d+)'/)?.[1];
  const apkName = line.match(/versionName='([^']+)'/)?.[1];
  if (apkCode !== String(versionCode) || apkName !== version) {
    console.error(`APK version mismatch: APK=${apkName}/${apkCode}, expected=${version}/${versionCode}`);
    process.exit(1);
  }
}

const bytes = readFileSync(apk);
const sha256 = createHash("sha256").update(bytes).digest("hex");
const size = statSync(apk).size;

const fileName = `foxnest-${version}-android-arm64.apk`;
const downloadsDir = resolve(root, "public/downloads");
const cleanApk = resolve(downloadsDir, fileName);
copyFileSync(apk, cleanApk);

const key = process.env.FOXNEST_UPDATER_KEY
  ?? spawnSync("security", ["find-generic-password", "-s", "com.ifox.foxnest.updater", "-a", "signing-private-key", "-w"], {
    encoding: "utf8",
  }).stdout?.trim();
if (!key) {
  console.error("failed to read minisign private key from keychain (or FOXNEST_UPDATER_KEY)");
  process.exit(1);
}

const sign = spawnSync("pnpm", ["tauri", "signer", "sign", "-p", "", "--app-version", version, cleanApk], {
  cwd: root,
  encoding: "utf8",
  env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: key },
});
if (sign.status !== 0) {
  console.error(`tauri signer sign failed: ${sign.stderr || sign.stdout}`);
  process.exit(1);
}

const sigBase64 = readFileSync(`${cleanApk}.sig`, "utf8").trim();
const signature = Buffer.from(sigBase64, "base64").toString("utf8");
writeFileSync(resolve(downloadsDir, `${fileName}.sig`), sigBase64);

const siteOrigin = process.env.FOXNEST_SITE_ORIGIN ?? "https://foxnest.ifox.dev";
const manifest = {
  version,
  versionCode,
  notes,
  pubDate: new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z"),
  url: `${siteOrigin}/downloads/${fileName}`,
  size,
  sha256,
  signature,
};
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`manifest written: ${version}/${versionCode}, ${size} bytes, sha256 ${sha256}`);
