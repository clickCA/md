import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    // e2e/android runs under `node --test` against a real device
    // (make android-e2e) — never in the browser suite.
    exclude: [...configDefaults.exclude, "e2e/**"],
    setupFiles: ["./src/test/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.test.{ts,tsx}",
        "src/test/**",
        "src/main.tsx",
        "src/vite-env.d.ts",
        "src/components/quire/vaultCorpus.generated.ts",
      ],
      // Enforced floors, set at the measured baseline (2026-12-08:
      // lines 60.76 · statements 58.66 · branches 55.15 · functions 50.4).
      // Ratchet UP as tests land; never lower to make a red build green.
      thresholds: {
        lines: 60,
        statements: 58,
        branches: 55,
        functions: 50,
      },
    },
    browser: {
      enabled: true,
      provider: playwright(),
      headless: true,
      instances: [{ browser: "chromium" }],
    },
  },
});
