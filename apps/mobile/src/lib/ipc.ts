/**
 * JS adapter over the vault-ffi Expo module (#126 engine-bridge spike).
 *
 * The Kotlin module speaks JSON strings in both directions (the
 * `core/vault-ffi` dispatcher contract) and rejects with the
 * `docs/api.md` error vocabulary; this adapter parses results into
 * values and rethrows failures as plain `{ code, message }` payloads,
 * exactly like the Tauri and web adapters (`@md/shared`'s
 * `AppErrorPayload` shape) — call sites need one error pipeline.
 * Arguments may carry credentials: they are serialized for the engine
 * call and never logged here.
 */
import VaultFfiModule from "../../modules/vault-ffi/src/VaultFfiModule";
import type { VaultEventPayload } from "../../modules/vault-ffi/src/VaultFfi.types";

export type VaultErrorCode =
  "auth" | "vault" | "path-escape" | "invalid-input" | "io" | "internal" | "stale";

export interface VaultErrorPayload {
  code: VaultErrorCode;
  message: string;
}

const ERROR_CODES: ReadonlySet<string> = new Set([
  "auth",
  "vault",
  "path-escape",
  "invalid-input",
  "io",
  "internal",
  "stale",
]);

/**
 * One session event, mirroring `poll_events_json` in
 * `core/vault-ffi/src/dispatch.rs`. DTO payloads (`status`, `sync`,
 * `conflicts`) stay untyped at this spike layer; the typed contract
 * lands with the shared IPC package work (#125 onward).
 */
export type VaultEvent =
  | { type: "statusChanged"; status: Record<string, unknown> }
  | { type: "syncPhase"; phase: string }
  | { type: "syncFinished"; sync: Record<string, unknown> }
  | { type: "syncFailed"; code: string; message: string }
  | { type: "externalChanges"; paths: string[] }
  | { type: "conflictsDetected"; conflicts: unknown }
  | { type: "noteStale"; path: string }
  | { type: string; [key: string]: unknown };

/** Structural minimum of the native module the adapter needs. */
export interface VaultFfiNativeLike {
  invoke(command: string, argsJson: string): Promise<string>;
  sessionOpen(root: string): Promise<string>;
  sessionInvoke(command: string, argsJson: string): Promise<string>;
  sessionClose(): Promise<void>;
  defaultVaultDir(): string;
  /** App sandbox root (`filesDir`); absent on older dev clients. */
  sandboxDir?: () => string;
  addListener(
    event: "onVaultEvent",
    listener: (params: VaultEventPayload) => void,
  ): { remove(): void };
}

export interface VaultIpc {
  /** Stateless dispatch; resolves with the parsed engine result. */
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  /** Open (or replace) the session; also starts the event poll. */
  sessionOpen(root: string): Promise<string>;
  /** Dispatch against the open session's vault. */
  sessionInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  sessionClose(): Promise<void>;
  /** App-sandbox vault home (`filesDir/vaults/default`). */
  defaultVaultDir(): string;
  /**
   * App sandbox root (`filesDir`): the `baseDir` the vault-manager
   * commands (`vaults_home`, `default_vault_dir`) take. Resolved from
   * the native module when it exposes one; derived from
   * `defaultVaultDir()` (`<sandbox>/vaults/default`) otherwise.
   */
  sandboxDir(): string;
  /** Subscribe to session events (parsed, fanned out per event). */
  onVaultEvent(listener: (event: VaultEvent) => void): { remove(): void };
}

/** Normalize any rejection shape to the `{ code, message }` payload. */
export function toVaultError(error: unknown): VaultErrorPayload {
  if (typeof error === "string" && error.length > 0) {
    return { code: "internal", message: error };
  }
  if (typeof error === "object" && error !== null) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    return {
      code:
        typeof code === "string" && ERROR_CODES.has(code) ? (code as VaultErrorCode) : "internal",
      message:
        typeof message === "string" && message.length > 0 ? message : "vault-ffi call failed",
    };
  }
  return { code: "internal", message: "vault-ffi call failed" };
}

function parseResult<T>(json: string): T {
  try {
    return JSON.parse(json) as T;
  } catch {
    // Never echo the raw payload back into logs/errors.
    throw {
      code: "internal",
      message: "vault-ffi: engine returned a non-JSON result",
    } satisfies VaultErrorPayload;
  }
}

/** Build an adapter around a native-module-shaped object (test seam). */
export function createVaultIpc(native: VaultFfiNativeLike): VaultIpc {
  async function call<T>(promise: Promise<string>): Promise<T> {
    let json: string;
    try {
      json = await promise;
    } catch (error) {
      throw toVaultError(error);
    }
    return parseResult<T>(json);
  }

  return {
    invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
      return call<T>(native.invoke(command, JSON.stringify(args ?? {})));
    },
    async sessionOpen(root: string): Promise<string> {
      try {
        return await native.sessionOpen(root);
      } catch (error) {
        throw toVaultError(error);
      }
    },
    sessionInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
      return call<T>(native.sessionInvoke(command, JSON.stringify(args ?? {})));
    },
    async sessionClose(): Promise<void> {
      try {
        await native.sessionClose();
      } catch (error) {
        throw toVaultError(error);
      }
    },
    defaultVaultDir(): string {
      return native.defaultVaultDir();
    },
    sandboxDir(): string {
      if (typeof native.sandboxDir === "function") return native.sandboxDir();
      // Older dev clients: the module only exposed
      // `<sandbox>/vaults/default`, so the sandbox root is two
      // segments up. Unrecognised shapes fall back to the default
      // dir itself (the engine then nests vaults under it).
      const fallback = native.defaultVaultDir().replace(/\/vaults\/default\/?$/, "");
      return fallback || native.defaultVaultDir();
    },
    onVaultEvent(listener: (event: VaultEvent) => void): { remove(): void } {
      return native.addListener("onVaultEvent", ({ eventsJson }) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(eventsJson);
        } catch {
          return; // the Rust side only ever serializes valid arrays
        }
        if (!Array.isArray(parsed)) return;
        for (const item of parsed) {
          if (typeof item === "object" && item !== null && "type" in item) {
            listener(item as VaultEvent);
          }
        }
      });
    },
  };
}

/** The app-wide adapter over the real native module. */
export const vaultIpc: VaultIpc = createVaultIpc(VaultFfiModule as unknown as VaultFfiNativeLike);
