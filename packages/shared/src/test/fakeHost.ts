import type { AppVisibility, Host } from "../host";

/**
 * Controllable host for the shared hook suites: visibility is flipped
 * explicitly (no DOM events to synthesize) and storage is a plain Map the
 * suite can clear between tests.
 */
class FakeHost implements Host {
  #visibility: AppVisibility = "visible";
  #visibleListeners = new Set<() => void>();
  #hiddenListeners = new Set<() => void>();
  readonly storageMap = new Map<string, string>();

  readonly storage = {
    getItem: (key: string): string | null => this.storageMap.get(key) ?? null,
    setItem: (key: string, value: string): void => {
      this.storageMap.set(key, value);
    },
  };

  visibilityState = (): AppVisibility => this.#visibility;

  onAppVisible = (fn: () => void): (() => void) => {
    this.#visibleListeners.add(fn);
    return () => {
      this.#visibleListeners.delete(fn);
    };
  };

  onAppHidden = (fn: () => void): (() => void) => {
    this.#hiddenListeners.add(fn);
    return () => {
      this.#hiddenListeners.delete(fn);
    };
  };

  /** Flip visibility and notify subscribers, like the real host would. */
  setVisibility(state: AppVisibility): void {
    this.#visibility = state;
    const listeners = state === "visible" ? this.#visibleListeners : this.#hiddenListeners;
    // Snapshot: a listener may unsubscribe itself while being called.
    for (const fn of Array.from(listeners)) fn();
  }
}

export const fakeHost = new FakeHost();

/** Back to a clean slate: visible again, stored prefs cleared. */
export function resetFakeHost(): void {
  fakeHost.storageMap.clear();
  fakeHost.setVisibility("visible");
}
