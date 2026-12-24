/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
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
if (isProEdition && (!existsSync(immersiveImpl) || !existsSync(accountPanelImpl))) {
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
    ],
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: [
        "icons/*.png",
        "dictionary/en-zh.json",
        "dictionary/ECDICT-LICENSE.txt",
      ],
      manifest: {
        name: "Foxnest",
        short_name: "Foxnest",
        description: "本地优先的 RSS / 播客阅读器，支持全文阅读、划词笔记、网页剪藏与离线翻译。",
        lang: "zh-CN",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "any",
        background_color: "#f7f7f5",
        theme_color: "#b4532a",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,json,png,svg,wasm,txt}"],
        // These must always be fetched fresh; precaching them would serve
        // stale version info / recommended feeds until the worker updates.
        globIgnores: ["updates/android-arm64.json", "recommendedFeeds.json"],
        // Without a denylist the SPA navigation fallback answers download link
        // clicks with index.html, corrupting browser APK downloads.
        navigateFallbackDenylist: [/^\/downloads\//, /^\/updates\//],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.destination === "image",
            handler: "CacheFirst",
            options: {
              cacheName: "foxnest-images",
              expiration: { maxEntries: 100, maxAgeSeconds: 30 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
    // Publish the community-maintained source list at the deployed site root
    // so already-installed apps can refresh it without a new release.
    {
      name: "copy-recommended-feeds",
      closeBundle() {
        copyFileSync(
          fileURLToPath(new URL("./src/data/recommendedFeeds.json", import.meta.url)),
          fileURLToPath(new URL("./dist/recommendedFeeds.json", import.meta.url)),
        );
      },
    },
    // Tauri bundles the whole frontendDist. The APK is only useful on the
    // deployed PWA/site, so strip it from app builds to avoid a 32MB penalty.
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
