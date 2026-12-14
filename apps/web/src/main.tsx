import { mountMdApp } from "@md/ui/mount";
import { installWebBackend } from "./backend/commands";

// Register the browser implementation of the Tauri command surface before
// the app mounts (every `invoke` call resolves through it).
installWebBackend();

mountMdApp();

// Installable/offline shell in production only (dev has no service worker).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js", { scope: "/" });
}
