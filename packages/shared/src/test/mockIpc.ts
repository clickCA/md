import { vi } from "vitest";
import { registerInvoke, type InvokeFn } from "../ipc";

/**
 * The one mock transport for the shared browser suites: registered as the
 * `@md/shared` singleton by the test setup, then driven per-suite with
 * `mockImplementation` — the same shape `@md/ui`'s suites use against the
 * Tauri mock, without depending on any Tauri package. Loosely typed on
 * purpose: suites configure per-command replies of many shapes.
 */
export const mockInvoke = vi.fn();

/** Install `mockInvoke` as the registered transport (idempotent). */
export function installMockIpc(): void {
  registerInvoke(mockInvoke as unknown as InvokeFn);
}
