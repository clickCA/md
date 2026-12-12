import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Node-side tests for the browser vault backend (platforms/web/web/src, moved
 *  there in the Phase 1 restructure; no DOM needed). */
export default defineConfig({
  root: r("../../platforms/web"),
  test: {
    include: ["web/src/**/*.test.ts"],
    environment: "node",
  },
});
