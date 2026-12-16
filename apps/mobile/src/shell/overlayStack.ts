/**
 * Overlay stack for system-back handling (#141) — the React Native
 * replacement for the webview-era `useBackClose` history-entry trick
 * (`packages/ui/src/hooks/useBackClose.ts`).
 *
 * Every modal/sheet/drawer registers itself while open; the app-level
 * `BackHandler` (see `OverlayStackProvider`) asks the stack on each
 * hardware back press. The topmost (most recently registered) overlay
 * closes first, and only an empty stack lets the press through — which
 * leaves the app / pops the router, exactly like the history-entry
 * version did with one entry per overlay.
 *
 * This module is pure and UI-free so the ordering rules are unit-testable
 * without a renderer; `OverlayStackProvider.tsx` binds it to React and
 * to `BackHandler`.
 */

export type OverlayClose = () => void;

export interface OverlayEntry {
  id: string;
  close: OverlayClose;
}

export class OverlayStack {
  private entries: OverlayEntry[] = [];

  get size(): number {
    return this.entries.length;
  }

  has(id: string): boolean {
    return this.entries.some((entry) => entry.id === id);
  }

  /** Ids from bottom to top (last element is what back closes first). */
  ids(): string[] {
    return this.entries.map((entry) => entry.id);
  }

  topId(): string | null {
    return this.entries.length > 0 ? this.entries[this.entries.length - 1].id : null;
  }

  /**
   * Register an overlay on top of the stack. Re-registering an id that is
   * already present replaces its close callback and moves it to the top —
   * a re-opened overlay is by definition the topmost one. Returns an
   * idempotent unregister function (safe to call from an effect cleanup
   * that races a re-registration: it only removes *this* registration if
   * it is still the current entry).
   */
  register(id: string, close: OverlayClose): () => void {
    this.unregister(id);
    const entry: OverlayEntry = { id, close };
    this.entries.push(entry);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const index = this.entries.indexOf(entry);
      if (index !== -1) this.entries.splice(index, 1);
    };
  }

  /** Remove an overlay by id wherever it sits. Returns whether it was present. */
  unregister(id: string): boolean {
    const index = this.entries.findIndex((entry) => entry.id === id);
    if (index === -1) return false;
    this.entries.splice(index, 1);
    return true;
  }

  /**
   * Handle one system-back press: pop and close the topmost overlay.
   * Returns `true` when an overlay consumed the press (the app stays),
   * `false` when nothing is open (the press falls through to the
   * router/OS, leaving the app).
   */
  handleBack(): boolean {
    const top = this.entries.pop();
    if (!top) return false;
    top.close();
    return true;
  }

  clear(): void {
    this.entries = [];
  }
}

export function createOverlayStack(): OverlayStack {
  return new OverlayStack();
}
