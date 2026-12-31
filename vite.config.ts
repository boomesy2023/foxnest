/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { copyFileSync, cpSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
// @ts-expect-error type error without @types/node package
import { resolve } from "node:path";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// Resolve the reader extension seam. The default build uses inert stubs;
// a local overlay may replace them at build time. Fail fast if an overlay
// is requested but its files are missing.
const isProEdition = process.env.FOXNEST_EDITION === "pro";
const fileUrl = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const immersiveImpl = isProEdition
  ? fileUrl("./pro/immersive/provider.tsx")
  : fileUrl("./src/features/reader/immersiveFree.ts");
const immersiveCss = isProEdition
  ? fileUrl("./pro/immersive/immersive.css")
  : fileUrl("./src/features/reader/immersiveEmpty.css");
const accountPanelImpl = isProEdition
  ? fileUrl("./pro/account/provider.tsx")
  : fileUrl("./src/features/account/accountPanelFree.ts");
const automationImpl = isProEdition
  ? fileUrl("./pro/automation/provider.tsx")
  : fileUrl("./src/features/automation/automationFree.ts");
const podcastOfflineImpl = isProEdition
  ? fileUrl("./pro/podcast/provider.tsx")
  : fileUrl("./src/features/podcast/offlineFree.ts");
if (
  isProEdition &&
  (!existsSync(immersiveImpl) ||
    !existsSync(accountPanelImpl) ||
    !existsSync(automationImpl) ||
    !existsSync(podcastOfflineImpl))
) {
  throw new Error(
    "FOXNEST_EDITION=pro requires a local source overlay that is not present. The default build is unaffected.",
  );
}

// Pro app builds use a dedicated output directory so they never overwrite the
// static website in dist/ (which build:site:standalone owns and Pages deploys).
const appOutDir = isProEdition ? "dist-pro-app" : "dist";

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  build: { outDir: appOutDir },
  // App builds only need a small subset of public/ at runtime. Skipping the
  // default full copy avoids bundling 178 MB of installers into the app output
  // and removing them afterwards (which also trips safe-delete bulk guards).
  publicDir: mode === "app" ? false : "public",
  resolve: {
    alias: [
      { find: /^@foxnest\/immersive$/, replacement: immersiveImpl },
      { find: /^@foxnest\/immersive-css$/, replacement: immersiveCss },
      { find: /^@foxnest\/account-panel$/, replacement: accountPanelImpl },
      { find: /^@foxnest\/automation$/, replacement: automationImpl },
      { find: /^@foxnest\/podcast$/, replacement: podcastOfflineImpl },
    ],
  },
  plugins: [
    react(),
    tailwindcss(),
    // Copy only the runtime assets the app needs; installers and update
    // manifests are served by the static site, not bundled into the app.
    ...(mode === "app"
      ? [
          {
            name: "copy-app-public-assets",
            closeBundle() {
              const projectRoot = fileURLToPath(new URL(".", import.meta.url));
              const out = resolve(projectRoot, appOutDir);
              for (const dir of ["icons", "dictionary"]) {
                cpSync(resolve(projectRoot, "public", dir), resolve(out, dir), { recursive: true });
              }
              for (const file of ["logo.svg", "logo-pro.svg", "logo.png", "tauri.svg"]) {
                const src = resolve(projectRoot, "public", file);
                if (existsSync(src)) copyFileSync(src, resolve(out, file));
              }
            },
          },
        ]
      : []),
  ],

  // Minimal unit tests for pure logic; jsdom supplies DOMParser/document and
  // works with DOMPurify (happy-dom 21 breaks DOMPurify 3.5 sanitization).
  test: {
    environment: "jsdom",
    globals: false,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    proxy: {
      "/functions/v1/app": "http://127.0.0.1:8000",
    },
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
