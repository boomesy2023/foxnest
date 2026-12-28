import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AppShell } from "./features/reader/immersiveSlot";
import { setUILanguage } from "./i18n";
import { useAppStore } from "./store/useAppStore";
import "./index.css";
// Reader extension styles. Resolves to an empty stylesheet by default.
import "@foxnest/immersive-css";

function I18nRoot() {
  const language = useAppStore((s) => s.settings.uiLanguage);
  setUILanguage(language);
  // Remount on language change so every module-level t() label refreshes.
  return <App key={language} />;
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <AppShell>
      <I18nRoot />
    </AppShell>
  </React.StrictMode>,
);
