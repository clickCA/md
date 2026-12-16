import { vi } from "vitest";

/**
 * One canonical mock for the Tauri boundary, applied to every test file via
 * `setupFiles` (vitest.config.ts). Suites configure specific command replies
 * with `vi.mocked(invoke)`; a suite needing entirely different behavior can
 * still override with its own local `vi.mock`.
 *
 * Product code now reaches the boundary through `@md/shared`'s injected
 * transport, so the mock below is also registered there — `vi.mocked(invoke)`
 * in a suite therefore controls exactly the fn the UI dispatches through.
 *
 * Keep this export list a superset of what `src/` imports from each module —
 * an import missing here is silently `undefined` in every suite.
 */
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class Channel {
    onmessage: ((event: unknown) => void) | null = null;
  },
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
  revealItemInDir: vi.fn(),
}));

import { Channel, invoke } from "@tauri-apps/api/core";
import { registerHost, registerInvoke } from "@md/shared";
import { browserHost } from "../lib/browserHost";

registerInvoke(invoke, Channel);
// The shared hooks read visibility/storage/reveal through the registered
// host — in the browser suites that is the real DOM implementation.
registerHost(browserHost);
