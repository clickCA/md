import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Node-side tests for the browser vault backend (web/src; no DOM needed). */
export default defineConfig({
  root: r("."),
  test: {
    include: ["web/src/**/*.test.ts"],
    environment: "node",
  },
});
