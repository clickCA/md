import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Web build: the same React UI, with the Tauri boundary swapped for the
 * browser backend (see `web/src`). `--mode web` flips `isWeb` in
 * `src/lib/platform.ts`, so the app uses the sandboxed vault manager instead
 * of the native folder picker.
 */
export default defineConfig({
  root: r("../../platforms/web/web"),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: "@tauri-apps/api/core", replacement: r("../../platforms/web/web/src/tauri/core.ts") },
      {
        find: "@tauri-apps/plugin-opener",
        replacement: r("../../platforms/web/web/src/tauri/opener.ts"),
      },
      {
        find: "@tauri-apps/plugin-dialog",
        replacement: r("../../platforms/web/web/src/tauri/dialog.ts"),
      },
      {
        find: "@tauri-apps/plugin-clipboard-manager",
        replacement: r("../../platforms/web/web/src/tauri/clipboard.ts"),
      },
      {
        find: "@tauri-apps/plugin-updater",
        replacement: r("../../platforms/web/web/src/tauri/updater.ts"),
      },
      {
        find: "@tauri-apps/plugin-process",
        replacement: r("../../platforms/web/web/src/tauri/process.ts"),
      },
      { find: "@", replacement: r("./src") },
    ],
  },
  build: { outDir: r("../../platforms/web/dist-web"), emptyOutDir: true },
  server: { port: 1421, strictPort: true },
});
