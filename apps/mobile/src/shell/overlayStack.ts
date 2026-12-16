/**
 * Pure overlay stack behind the RN replacement for the WebView era's
 * `useBackClose` (`packages/ui/src/hooks/useBackClose.ts`): every
 * modal/sheet/drawer that is open registers itself here, and a system
 * back press pops (closes) the topmost entry instead of leaving the
 * app. When the stack is empty the caller lets the router's default
 * back handling run — at the root screen that leaves the app, on a
 * pushed route it pops the route.
 *
 * Order is registration order: the last overlay pushed is the first
 * popped, so nested overlays close inside-out. Re-pushing an existing
 * id moves it to the top (and refreshes its close callback) instead of
 * stacking duplicates, which keeps re-renders from piling up entries.
 */

export interface OverlayEntry {
  id: string;
  /** Invoked when a back press pops this entry. Should close the UI. */
  close: () => void;
}

export interface OverlayStack {
  /** Register `entry` as the new topmost overlay. */
  push(entry: OverlayEntry): void;
  /** Unregister `id` without invoking its close callback (UI-initiated close). */
  remove(id: string): boolean;
  /**
   * Pop the topmost overlay, invoking its close callback.
   * Returns false (and invokes nothing) when the stack is empty.
   */
  popTop(): boolean;
  /** Id of the topmost overlay, or null when empty. */
  peek(): string | null;
  /** Drop every entry without invoking close callbacks (test/teardown helper). */
  clear(): void;
  readonly size: number;
}

export function createOverlayStack(): OverlayStack {
  let entries: OverlayEntry[] = [];
  return {
    push(entry) {
      entries = [...entries.filter((candidate) => candidate.id !== entry.id), entry];
    },
    remove(id) {
      const before = entries.length;
      entries = entries.filter((candidate) => candidate.id !== id);
      return entries.length !== before;
    },
    popTop() {
      const top = entries[entries.length - 1];
      if (!top) return false;
      // Remove before invoking close so a close that synchronously
      // unregisters (cleanup on unmount) finds a consistent stack.
      entries = entries.slice(0, -1);
      top.close();
      return true;
    },
    peek() {
      return entries.length > 0 ? entries[entries.length - 1].id : null;
    },
    clear() {
      entries = [];
    },
    get size() {
      return entries.length;
    },
  };
}
