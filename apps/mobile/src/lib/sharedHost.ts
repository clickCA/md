/**
 * Registers the mobile transport + host capabilities with
 * `@md/shared` (#143), the RN equivalent of `@md/ui`'s
 * `mount.tsx`: the shared `invoke` singleton (behind `useVault`)
 * goes straight to the stateless vault-ffi dispatcher adapter, and
 * the host capabilities map onto `AppState` plus a session-only
 * key-value store (the autosync pref; `Host.storage` is synchronous
 * by contract, and SecureStore is not — the documented degradation
 * in `@md/shared`'s `host.ts`).
 *
 * Idempotent: the first call wins, so the module-scope registration
 * in `app/index.tsx` and any later explicit call agree.
 */
import { AppState } from "react-native";

import { registerHost, registerInvoke } from "@md/shared";

import { vaultIpc } from "./ipc";

let registered = false;

export function registerMobileSharedHosts(): void {
  if (registered) return;
  registered = true;

  registerInvoke((command, args) => vaultIpc.invoke(command, args));

  const sessionStore = new Map<string, string>();
  registerHost({
    visibilityState: () =>
      AppState.currentState === "hidden" || AppState.currentState === "inactive"
        ? "hidden"
        : "visible",
    onAppVisible: (fn) => {
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") fn();
      });
      return () => subscription.remove();
    },
    onAppHidden: (fn) => {
      const subscription = AppState.addEventListener("change", (state) => {
        if (state !== "active") fn();
      });
      return () => subscription.remove();
    },
    storage: {
      getItem: (key) => sessionStore.get(key) ?? null,
      setItem: (key, value) => {
        sessionStore.set(key, value);
      },
    },
    // revealInDir intentionally absent — mobile has no file manager
    // to reveal a sandboxed path in (the shared hook degrades to a
    // no-op, exactly like the web shim).
  });
}
