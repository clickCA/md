import { fileURLToPath } from "node:url";
import { playwright } from "@vitest/browser-playwright";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Two suites, mirroring what they prove:
 * - `node` — the DOM-free contract (the `.test.ts` files): IPC, DTO model,
 *   diff, spring. Runs with no DOM at all, which is the #125 guarantee.
 * - `browser` — the React hooks (the `.test.tsx` files): real Chromium via
 *   Playwright, like `@md/ui`'s suite, with the mock transport + fake host
 *   from `src/test/setup.ts` registered instead of a Tauri boundary.
 */
export default defineConfig({
  root: r("."),
  test: {
    projects: [
      {
        test: {
          name: "node",
          include: ["src/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        plugins: [react()],
        test: {
          name: "browser",
          include: ["src/**/*.test.tsx"],
          setupFiles: ["./src/test/setup.ts"],
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            instances: [{ browser: "chromium" }],
          },
        },
      },
    ],
  },
});
