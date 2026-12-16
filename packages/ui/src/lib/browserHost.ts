import { revealItemInDir } from "@tauri-apps/plugin-opener";
import type { Host } from "@md/shared";

/**
 * The browser host capabilities for the shared hooks (`@md/shared`'s
 * `Host`): page visibility/focus, the OS file-manager reveal (real on
 * desktop, a no-op in the web shim), and `localStorage`-backed prefs.
 * Registered from `mount.tsx` before the app renders; a mobile host
 * registers its own equivalents (`AppState`, on-device storage) instead.
 *
 * Visibility semantics match what `useVault` had inline: a sync fires
 * when the page becomes visible or regains focus, and is skipped while
 * the page is hidden.
 */
export const browserHost: Host = {
  visibilityState: () => (document.visibilityState === "hidden" ? "hidden" : "visible"),

  onAppVisible: (fn) => {
    const onActive = () => {
      if (document.visibilityState === "visible") fn();
    };
    document.addEventListener("visibilitychange", onActive);
    window.addEventListener("focus", onActive);
    return () => {
      document.removeEventListener("visibilitychange", onActive);
      window.removeEventListener("focus", onActive);
    };
  },

  onAppHidden: (fn) => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") fn();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
    };
  },

  revealInDir: (path) => revealItemInDir(path),

  storage: {
    getItem: (key) => {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem: (key, value) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        /* private mode — session-only */
      }
    },
  },
};
