import React from "react";
import ReactDOM from "react-dom/client";
import App from "../../../../legacy/tauri-app/src/App";
import { applyTypography, loadTypography } from "../../../../legacy/tauri-app/src/lib/typography";
import "../../../../legacy/tauri-app/src/index.css";
import { installWebBackend } from "./backend/commands";

// Register the browser implementation of the Tauri command surface before
// the app mounts (every `invoke` call resolves through it).
installWebBackend();

// Apply persisted editor typography before the first paint to avoid a
// visible font/size flash when a note opens.
applyTypography(loadTypography());

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Installable/offline shell in production only (dev has no service worker).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js", { scope: "/" });
}
