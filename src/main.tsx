import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AppShell } from "./features/reader/immersiveSlot";
import "./index.css";
// Reader extension styles. Resolves to an empty stylesheet by default.
import "@foxnest/immersive-css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <AppShell>
      <App />
    </AppShell>
  </React.StrictMode>,
);
