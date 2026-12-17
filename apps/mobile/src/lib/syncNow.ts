/**
 * `syncNow` — one honest sync cycle for the foreground and for the
 * headless background task (#128 spike).
 *
 * The #126 engine module exposes no `syncNow()` of its own: the
 * shared `docs/api.md` surface is the stateless `vault_sync`
 * command over the JSON dispatcher (`vault_invoke` in Rust, the
 * Kotlin `invoke` here). This helper is that call, shaped for reuse:
 *
 * 1. resolve the vault dir from the module (`defaultVaultDir`),
 * 2. `vault_make {dir}` — idempotent open-or-create, so a cold
 *    headless run against a fresh install still syncs instead of
 *    failing on a missing vault,
 * 3. read credentials from SecureStore *per call* (never cached,
 *    never logged, never passed anywhere else),
 * 4. `vault_sync {dir, credentials?}` — omitting `credentials`
 *    entirely when none are saved (public remotes / no remote).
 *
 * The outcome carries only the sync DTO's non-secret fields
 * (`action`, conflict count) plus timing, for logcat/UI evidence.
 * Failures rethrow as the adapter's `{ code, message }` payloads;
 * error messages from the engine never contain the credentials.
 */
import { loadCredentials, type CredentialStoreLike, type SyncCredentials } from "./credentials";
import { vaultIpc, type VaultIpc } from "./ipc";

export interface SyncNowDeps {
  ipc: Pick<VaultIpc, "invoke" | "defaultVaultDir">;
  loadCredentials(): Promise<SyncCredentials | null>;
  now(): number;
  /** Vault to sync; defaults to the module's default vault. */
  vaultDir?: string;
}

export interface SyncResultDto {
  action?: string;
  head?: string | null;
  remote?: string | null;
  conflicts?: unknown[];
}

export interface SyncNowOutcome {
  action: string | null;
  conflictCount: number;
  hadCredentials: boolean;
  elapsedMs: number;
}

export async function syncNow(deps: SyncNowDeps): Promise<SyncNowOutcome> {
  const started = deps.now();
  const dir = deps.vaultDir ?? deps.ipc.defaultVaultDir();
  await deps.ipc.invoke("vault_make", { dir });
  const credentials = await deps.loadCredentials();
  const result = await deps.ipc.invoke<SyncResultDto>("vault_sync", {
    dir,
    ...(credentials ? { credentials } : {}),
  });
  return {
    action: result.action ?? null,
    conflictCount: Array.isArray(result.conflicts) ? result.conflicts.length : 0,
    hadCredentials: credentials !== null,
    elapsedMs: deps.now() - started,
  };
}

/** Real-deps binding used by the screens and the background task. */
export function syncNowWithDefaults(
  overrides: {
    ipc?: SyncNowDeps["ipc"];
    store?: CredentialStoreLike;
    vaultDir?: string;
  } = {},
): Promise<SyncNowOutcome> {
  return syncNow({
    ipc: overrides.ipc ?? vaultIpc,
    loadCredentials: () => loadCredentials(overrides.store),
    now: () => Date.now(),
    vaultDir: overrides.vaultDir,
  });
}
