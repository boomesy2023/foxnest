import React from "react";
import ReactDOM from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import { AppShell } from "./features/reader/immersiveSlot";
import { isTauri } from "./lib/db";
import "./index.css";
// Reader extension styles. Resolves to an empty stylesheet by default.
import "@foxnest/immersive-css";

if (!isTauri()) {
  registerSW({ immediate: true });
  if (navigator.storage?.persist) void navigator.storage.persist();
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <AppShell>
      <App />
    </AppShell>
  </React.StrictMode>,
);
