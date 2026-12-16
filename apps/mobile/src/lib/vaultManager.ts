// Credentials pass per call only — never log them.
import {
  sanitizeVaultName,
  type Creds,
  type Probe,
  type SearchHit,
  type VaultInfo,
} from "@md/shared";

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
  vaultsHome(): Promise<string>;
  listVaults(home?: string): Promise<VaultInfo[]>;
  createVault(name: string, remoteUrl?: string | null): Promise<{ dir: string; name: string }>;
  cloneVault(url: string, name?: string | null, credentials?: Creds | null): Promise<VaultInfo>;
  probeVault(dir: string): Promise<Probe>;
  listNotes(dir: string): Promise<string[]>;
  searchNotes(dir: string, query: string): Promise<SearchHit[]>;
  readLastVault(): Promise<string | null>;
  rememberVault(dir: string): Promise<void>;
  // Probe failure keeps the entry; a non-vault probe forgets it.
  reopenLastVault(): Promise<string | null>;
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
    searchNotes(dir: string, query: string): Promise<SearchHit[]> {
      const q = query.trim();
      if (!q) return Promise.resolve([]);
      return ipc.invoke<SearchHit[]>("search_notes", { dir, query: q });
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
        return null;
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

export const vaultManager: VaultManager = createVaultManager();
