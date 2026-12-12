/**
 * Web-only bookkeeping kept in localStorage: which vaults this browser
 * knows, the last one opened, and per-vault device settings (remote list,
 * selective-sync toggle). Vault *content* lives in OPFS as plain files.
 */

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StoredVault {
  name: string;
  dir: string;
}

export interface RemoteConfig {
  primary: string;
  remotes: Record<string, string>;
}

const VAULTS_KEY = "md.web.vaults";
const LAST_KEY = "md.web.lastVault";

export function settingsKey(dir: string, key: string): string {
  return `md.web.${key}:${dir}`;
}

export function getSetting(storage: StorageLike, dir: string, key: string): string | null {
  return storage.getItem(settingsKey(dir, key));
}

export function setSetting(
  storage: StorageLike,
  dir: string,
  key: string,
  value: string | null,
): void {
  if (value === null) storage.removeItem(settingsKey(dir, key));
  else storage.setItem(settingsKey(dir, key), value);
}

export class VaultRegistry {
  constructor(private readonly storage: StorageLike) {}

  home(): string {
    return "/vaults";
  }

  defaultDir(): string {
    return "/vaults/default";
  }

  list(): StoredVault[] {
    try {
      const parsed: unknown = JSON.parse(this.storage.getItem(VAULTS_KEY) ?? "[]");
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (v): v is StoredVault =>
          typeof v === "object" &&
          v !== null &&
          typeof (v as StoredVault).name === "string" &&
          typeof (v as StoredVault).dir === "string",
      );
    } catch {
      return [];
    }
  }

  save(vaults: StoredVault[]): void {
    this.storage.setItem(VAULTS_KEY, JSON.stringify(vaults));
  }

  add(vault: StoredVault): void {
    const all = this.list().filter((v) => v.dir !== vault.dir);
    all.push(vault);
    all.sort((a, b) => a.name.localeCompare(b.name));
    this.save(all);
  }

  remove(dir: string): void {
    this.save(this.list().filter((v) => v.dir !== dir));
  }

  last(): string | null {
    return this.storage.getItem(LAST_KEY);
  }

  remember(dir: string): void {
    this.storage.setItem(LAST_KEY, dir);
  }
}

export function loadRemotes(storage: StorageLike, dir: string): RemoteConfig {
  try {
    const raw = storage.getItem(settingsKey(dir, "remotes"));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RemoteConfig>;
      if (parsed.remotes && typeof parsed.primary === "string") {
        return { primary: parsed.primary, remotes: parsed.remotes };
      }
    }
  } catch {
    /* fall through to the legacy single-remote key */
  }
  const legacy = getSetting(storage, dir, "remoteUrl");
  return { primary: "origin", remotes: legacy ? { origin: legacy } : {} };
}

export function saveRemotes(storage: StorageLike, dir: string, config: RemoteConfig): void {
  setSetting(storage, dir, "remotes", JSON.stringify(config));
}

export function primaryRemoteUrl(storage: StorageLike, dir: string): string | null {
  const config = loadRemotes(storage, dir);
  return config.remotes[config.primary] ?? null;
}
