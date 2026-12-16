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
    // No revealInDir: sandboxed paths have no file-manager target.
  });
}
