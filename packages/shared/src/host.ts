/**
 * Host capabilities the shared vault hooks need but cannot provide
 * themselves: app visibility, a file-manager reveal, and device-local
 * key-value storage.
 *
 * `@md/shared` stays DOM-free (and React-Native-free), so each host
 * registers its own implementation before mounting the UI — the browser
 * hosts register their `document`/`window` version from `@md/ui`, a
 * mobile host registers its `AppState`/storage equivalents. Anything not
 * provided degrades to a harmless default: the app is assumed visible,
 * the reveal is a no-op, and prefs live for the session only. That keeps
 * the hooks safe to mount with no host registered at all (unit tests,
 * server rendering).
 */

export type AppVisibility = "visible" | "hidden";

/** The synchronous slice of a Web Storage-shaped store the hooks use. */
export interface HostStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface Host {
  /** Subscribe to the app becoming visible/active; returns an unsubscribe fn. */
  onAppVisible?: (fn: () => void) => () => void;
  /** Subscribe to the app being hidden/backgrounded; returns an unsubscribe fn. */
  onAppHidden?: (fn: () => void) => () => void;
  /** Current visibility when the host knows it; absent means "assume visible". */
  visibilityState?: () => AppVisibility;
  /** Reveal an absolute path in the OS file manager (desktop); no-op when absent. */
  revealInDir?: (path: string) => Promise<void> | void;
  /** Device-local storage for prefs (e.g. the autosync toggle); absent = session-only. */
  storage?: HostStorage;
}

let currentHost: Host = {};

/** Install the host capabilities for the shared hooks (call before mounting). */
export function registerHost(host: Host): Host {
  currentHost = host;
  return host;
}

/** The registered host, or inert defaults when no host has registered yet. */
export function getHost(): Host {
  return currentHost;
}
