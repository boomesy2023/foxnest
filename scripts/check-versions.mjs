#!/usr/bin/env node
// Keep the four places that declare the app version in sync.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";

const root = resolve(process.argv[2] ?? ".");
const read = (p) => readFileSync(resolve(root, p), "utf8");

const pkg = JSON.parse(read("package.json")).version;
const cargoMatch = read("src-tauri/Cargo.toml").match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m);
const cargo = cargoMatch?.[1];
const tauri = JSON.parse(read("src-tauri/tauri.conf.json")).version;
const manifest = JSON.parse(read("public/updates/android-arm64.json"));

const versions = { "package.json": pkg, "Cargo.toml": cargo, "tauri.conf.json": tauri, "android-arm64.json": manifest.version };
const errors = [];
const unique = new Set(Object.values(versions));
if (unique.size !== 1) {
  errors.push(`version mismatch: ${Object.entries(versions).map(([k, v]) => `${k}=${v}`).join(", ")}`);
}

const patch = pkg.split(".")[2];
if (!Number.isInteger(manifest.versionCode) || !String(manifest.versionCode).endsWith(String(patch))) {
  errors.push(`versionCode ${manifest.versionCode} does not match patch ${patch}`);
}
if (typeof manifest.notes !== "string" || !manifest.notes.trim()) {
  errors.push("android-arm64.json notes is empty (release notes required)");
}

if (errors.length > 0) {
  console.error("version check failed:");
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`version check OK: ${pkg} (versionCode ${manifest.versionCode})`);
