import { defineConfig } from "vitest/config";

/** Node-side tests for the browser vault backend (no DOM needed). */
export default defineConfig({
  test: {
    include: ["web/src/**/*.test.ts"],
    environment: "node",
  },
});
