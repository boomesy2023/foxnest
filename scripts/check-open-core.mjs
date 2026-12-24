#!/usr/bin/env node
// Guard the open-core boundary: paid/account/immersive implementation must
// never appear in the free build output. Run after `pnpm build`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import process from "node:process";

const TEXT_EXTENSIONS = new Set([
  ".js", ".mjs", ".cjs", ".css", ".html", ".json", ".svg", ".txt", ".map", ".webmanifest",
]);

// Literals that only exist in the private `pro/` overlay. Keep this list
// aligned with pro/account and pro/immersive; avoid generic words that could
// legitimately appear in free copy.
const FORBIDDEN = [
  "foxnest:account:",
  "createLocalAccount",
  "PBKDF2",
  "解锁身份",
  "阅读排版设置",
  "激活码",
  "Foxnest Pro",
];

const root = resolve(process.argv[2] ?? "dist");

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      walk(path, out);
    } else if (TEXT_EXTENSIONS.has(entry.slice(entry.lastIndexOf(".")))) {
      out.push(path);
    }
  }
  return out;
}

const files = walk(root);
const violations = [];

for (const file of files) {
  const content = readFileSync(file, "utf8");
  for (const needle of FORBIDDEN) {
    if (content.includes(needle)) {
      violations.push(`${relative(root, file)}: "${needle}"`);
    }
  }
}

if (violations.length > 0) {
  console.error(`open-core guard failed: ${violations.length} forbidden marker(s) in ${root}`);
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}

console.log(`open-core guard OK: ${files.length} text files in ${relative(process.cwd(), root) || "."}`);
