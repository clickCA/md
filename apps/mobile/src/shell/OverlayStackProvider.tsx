import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { BackHandler } from "react-native";

import { createOverlayStack, type OverlayStack } from "./overlayStack";

const OverlayStackContext = createContext<OverlayStack | null>(null);

/**
 * Root owner of the overlay stack (mounted once in `app/_layout.tsx`).
 * Installs the single hardware-back listener: a press pops the
 * topmost registered overlay and is consumed; with nothing open the
 * listener returns false so the router default applies (pop the
 * route, or leave the app at the root) — the RN equivalent of the
 * WebView shell's one-history-entry-per-overlay rule.
 */
export function OverlayStackProvider({ children }: { children: ReactNode }) {
  const [stack] = useState(createOverlayStack);
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => stack.popTop());
    return () => subscription.remove();
  }, [stack]);
  return <OverlayStackContext.Provider value={stack}>{children}</OverlayStackContext.Provider>;
}

/** The root stack, or null outside the provider (see `useBackClose`). */
export function useOverlayStack(): OverlayStack | null {
  return useContext(OverlayStackContext);
}

/**
 * RN replacement for `useBackClose`: while `open`, register this
 * overlay with the root stack so a system back press closes it before
 * anything underneath (and only leaves the app when nothing is open).
 * Closing from the UI (`open` flips false / unmount) unregisters
 * without invoking `close`.
 *
 * Outside an `OverlayStackProvider` (standalone reuse, tests) it
 * falls back to its own BackHandler listener with the same semantics.
 */
export function useBackClose(open: boolean, close: () => void): void {
  const stack = useOverlayStack();
  const id = useId();
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  useEffect(() => {
    if (!open) return;
    if (stack) {
      stack.push({ id, close: () => closeRef.current() });
      return () => {
        stack.remove(id);
      };
    }
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      closeRef.current();
      return true;
    });
    return () => subscription.remove();
  }, [open, stack, id]);
}
