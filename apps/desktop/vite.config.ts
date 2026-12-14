import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Tauri desktop host: mounts `@md/ui` against the real `@tauri-apps/api` and
 * the Rust shell in `src-tauri/`. Fixed port 1420 (tauri.conf.json devUrl);
 * port 1421 is the web dev server.
 */
export default defineConfig(async () => ({
  plugins: [react(), tailwindcss()],
  // App icons/favicon live with the web host; reuse them for desktop.
  publicDir: r("../web/public"),
  resolve: {
    alias: {
      "@": r("../../packages/ui/src"),
    },
  },
  clearScreen: false,
  build: {
    chunkSizeWarningLimit: 600,
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
}));
