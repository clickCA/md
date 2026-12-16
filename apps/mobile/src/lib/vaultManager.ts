/**
 * Vault manager operations (#143) — the RN mirror of the mobile
 * branch in `@md/ui`'s `App.tsx` (create / clone / list / reopen),
 * over the stateless JSON dispatcher (`apps/mobile/src/lib/ipc.ts`).
 *
 * Every engine call uses the dispatcher's mobile argument shapes
 * (`docs/api.md`, "JSON dispatcher"): `vaults_home {baseDir}`,
 * `vault_list {home}`, `vault_clone {home, url, name?, credentials?}`,
 * `vault_make {dir, remoteUrl?}`, `vault_probe {dir}`. The vaults
 * home is the app sandbox directory the vault-ffi module exposes
 * (`sandboxDir()` → `vaults_home` returns `<baseDir>/vaults`).
 *
 * Credentials: read per call from `expo-secure-store` (see
 * `credentials.ts`), passed only as the `credentials` argument of
 * the call that needs them, and never logged, returned in outcomes,
 * or persisted by the engine. Failures propagate as the adapter's
 * typed `{ code, message }` payloads (`auth`, `vault`,
 * `invalid-input`, …) so callers can prompt for credentials on
 * `auth` and surface every other code distinctly.
 *
 * The last-opened vault persists in the same SecureStore-backed
 * store under the web build's `md.lastVault` key, so kill + relaunch
 * reopens it (probe-gated, mirroring `readLastVault` boot in
 * `@md/ui`).
 */
import { sanitizeVaultName, type Creds, type Probe, type VaultInfo } from "@md/shared";

import {
  loadCredentials as loadStoredCredentials,
  saveCredentials as storeCredentialPair,
  type CredentialStoreLike,
  type SyncCredentials,
} from "./credentials";
import { vaultIpc, type VaultIpc } from "./ipc";

export const LAST_VAULT_KEY = "md.lastVault";

export interface VaultManagerDeps {
  ipc: Pick<VaultIpc, "invoke" | "sandboxDir">;
  store: CredentialStoreLike;
  loadCredentials(): Promise<SyncCredentials | null>;
  storeCredentials(credentials: SyncCredentials): Promise<void>;
}

export interface VaultManager {
  /** `<sandbox>/vaults`, created on demand by the engine. */
  vaultsHome(): Promise<string>;
  /** Every vault under the sandboxed home (loads the home if not given). */
  listVaults(home?: string): Promise<VaultInfo[]>;
  /** Create (or open-or-set-remote) a vault under the sandboxed home. */
  createVault(name: string, remoteUrl?: string | null): Promise<{ dir: string; name: string }>;
  /** Clone a git remote into the sandboxed home (one attempt). */
  cloneVault(url: string, name?: string | null, credentials?: Creds | null): Promise<VaultInfo>;
  probeVault(dir: string): Promise<Probe>;
  /** Vault-relative note paths (the workspace placeholder's list). */
  listNotes(dir: string): Promise<string[]>;
  readLastVault(): Promise<string | null>;
  rememberVault(dir: string): Promise<void>;
  /**
   * The last-opened vault when it still probes as a vault; a stale
   * entry (probes fine but is not a vault) is forgotten, a probe
   * failure keeps it for the next launch.
   */
  reopenLastVault(): Promise<string | null>;
  /** Stored credentials for this call, or `null` when none are saved. */
  loadCredentials(): Promise<Creds | null>;
  storeCredentials(credentials: Creds): Promise<void>;
}

function defaultStore(): CredentialStoreLike {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const SecureStore = require("expo-secure-store") as typeof import("expo-secure-store");
  return SecureStore;
}

function joinPath(home: string, name: string): string {
  return `${home.replace(/\/+$/, "")}/${name}`;
}

export function createVaultManager(deps: Partial<VaultManagerDeps> = {}): VaultManager {
  const ipc = deps.ipc ?? vaultIpc;
  const store = deps.store ?? defaultStore();
  const manager: VaultManager = {
    vaultsHome(): Promise<string> {
      return ipc.invoke<string>("vaults_home", { baseDir: ipc.sandboxDir() });
    },
    async listVaults(home?: string): Promise<VaultInfo[]> {
      const container = home ?? (await manager.vaultsHome());
      return ipc.invoke<VaultInfo[]>("vault_list", { home: container });
    },
    async createVault(
      name: string,
      remoteUrl?: string | null,
    ): Promise<{ dir: string; name: string }> {
      const home = await manager.vaultsHome();
      const safe = sanitizeVaultName(name);
      const dir = joinPath(home, safe);
      const trimmed = remoteUrl?.trim();
      await ipc.invoke("vault_make", { dir, remoteUrl: trimmed ? trimmed : null });
      return { dir, name: safe };
    },
    cloneVault(url: string, name?: string | null, credentials?: Creds | null): Promise<VaultInfo> {
      // Credentials travel only inside this call's arguments; they
      // are omitted entirely when absent (public remotes, first
      // attempt before the prompt).
      return manager.vaultsHome().then((home) =>
        ipc.invoke<VaultInfo>("vault_clone", {
          home,
          url: url.trim(),
          name: name?.trim() ? name.trim() : null,
          ...(credentials ? { credentials } : {}),
        }),
      );
    },
    probeVault(dir: string): Promise<Probe> {
      return ipc.invoke<Probe>("vault_probe", { dir });
    },
    listNotes(dir: string): Promise<string[]> {
      return ipc.invoke<string[]>("note_list", { dir });
    },
    async readLastVault(): Promise<string | null> {
      const value = await store.getItemAsync(LAST_VAULT_KEY);
      return value && value.trim() ? value : null;
    },
    async rememberVault(dir: string): Promise<void> {
      await store.setItemAsync(LAST_VAULT_KEY, dir);
    },
    async reopenLastVault(): Promise<string | null> {
      const last = await manager.readLastVault();
      if (!last) return null;
      let probe: Probe;
      try {
        probe = await manager.probeVault(last);
      } catch {
        return null; // transient failure — keep the entry for next launch
      }
      if (probe.isVault) return last;
      await store.deleteItemAsync(LAST_VAULT_KEY).catch(() => undefined);
      return null;
    },
    loadCredentials(): Promise<Creds | null> {
      return (deps.loadCredentials ?? (() => loadStoredCredentials(store)))();
    },
    storeCredentials(credentials: Creds): Promise<void> {
      return (deps.storeCredentials ?? ((c) => storeCredentialPair(c, store)))(credentials);
    },
  };
  return manager;
}

/** App-wide manager over the real engine adapter + SecureStore. */
export const vaultManager: VaultManager = createVaultManager();
