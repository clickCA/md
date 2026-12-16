import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { BackHandler } from "react-native";

import { createOverlayStack, type OverlayClose, type OverlayStack } from "./overlayStack";

const OverlayStackContext = createContext<OverlayStack | null>(null);

/**
 * Owns the app-wide overlay stack and the single hardware-back listener
 * that drains it. Mount once at the root (`app/_layout.tsx`), inside the
 * theme/safe-area providers. Individual overlays never touch
 * `BackHandler` themselves — they register via `useRegisterOverlay`, so
 * ordering (topmost first) is decided in one place.
 */
export function OverlayStackProvider({ children }: { children: ReactNode }) {
  const [stack] = useState(createOverlayStack);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () =>
      stack.handleBack(),
    );
    return () => subscription.remove();
  }, [stack]);

  return <OverlayStackContext.Provider value={stack}>{children}</OverlayStackContext.Provider>;
}

export function useOverlayStack(): OverlayStack {
  const stack = useContext(OverlayStackContext);
  if (!stack) {
    throw new Error("useOverlayStack must be used inside <OverlayStackProvider>");
  }
  return stack;
}

/**
 * Register an overlay while `active` (the RN replacement for
 * `useBackClose(open, close)`): system back pops the topmost registered
 * overlay — this one only when nothing registered later is still open —
 * and the press leaves the app when the stack is empty. Closing from the
 * UI unregisters via `active` going false, keeping the stack level with
 * the visible overlays. The latest `close` is read through a ref, so
 * inline callbacks don't churn the registration.
 */
export function useRegisterOverlay(id: string, active: boolean, close: OverlayClose): void {
  const stack = useOverlayStack();
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    if (!active) return;
    return stack.register(id, () => closeRef.current());
    // Re-register only when identity/activity changes; `close` is read
    // through closeRef above.
  }, [stack, id, active]);
}
