/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { copyFileSync, existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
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

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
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
    // Tauri bundles the whole frontendDist. The APK is only served by the
    // static distribution site (build:site), so strip it from app builds.
    ...(mode === "app"
      ? [
          {
            name: "exclude-downloads-from-app",
            closeBundle() {
              rmSync(fileURLToPath(new URL("./dist/downloads", import.meta.url)), {
                recursive: true,
                force: true,
              });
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
