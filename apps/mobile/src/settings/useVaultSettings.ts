import { useCallback, useEffect, useState } from "react";

import { toVaultError, vaultIpc, type VaultErrorPayload, type VaultIpc } from "../lib/ipc";

/** The `StatusDto` fields this screen reads (see docs/api.md). */
export interface VaultStatusLike {
  root: string;
  head: string | null;
  remoteMain: string | null;
  pending: boolean;
  /** True when excluded files participate in sync (full sync). */
  syncExcluded: boolean;
}

/** The `GitState` fields this screen reads. */
export interface VaultGitStateLike {
  remoteUrl: string | null;
  branch: string;
  head: string | null;
}

export interface UseVaultSettings {
  status: VaultStatusLike | null;
  git: VaultGitStateLike | null;
  loading: boolean;
  busy: boolean;
  error: VaultErrorPayload | null;
  reload(): void;
  setSyncExcluded(on: boolean): Promise<void>;
}

interface VaultSnapshot {
  status: VaultStatusLike;
  git: VaultGitStateLike | null;
}

/** One status + remote read; a git failure only drops the remote line. */
async function readVault(ipc: VaultIpc, dir: string): Promise<VaultSnapshot> {
  const [status, git] = await Promise.all([
    ipc.invoke<VaultStatusLike>("vault_status", { dir }),
    ipc.invoke<VaultGitStateLike>("git_state_cmd", { dir }).catch(() => null),
  ]);
  return { status, git };
}

/**
 * Vault settings over the stateless IPC adapter (#154): status + remote
 * for display, and the selective-sync toggle dispatched as
 * `vault_set_sync_excluded` with the mobile `{ dir, on }` shape. The
 * engine returns the fresh `Status`, so the switch reflects disk truth
 * instead of optimistic state.
 */
export function useVaultSettings(dir: string, ipc: VaultIpc = vaultIpc): UseVaultSettings {
  const [status, setStatus] = useState<VaultStatusLike | null>(null);
  const [git, setGit] = useState<VaultGitStateLike | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<VaultErrorPayload | null>(null);

  useEffect(() => {
    if (!dir) return;
    let cancelled = false;
    void (async () => {
      try {
        const snapshot = await readVault(ipc, dir);
        if (cancelled) return;
        setStatus(snapshot.status);
        setGit(snapshot.git);
        setError(null);
      } catch (e) {
        if (!cancelled) setError(toVaultError(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dir, ipc]);

  const reload = useCallback(async () => {
    if (!dir) return;
    try {
      const snapshot = await readVault(ipc, dir);
      setStatus(snapshot.status);
      setGit(snapshot.git);
      setError(null);
    } catch (e) {
      setError(toVaultError(e));
    }
  }, [dir, ipc]);

  const setSyncExcluded = useCallback(
    async (on: boolean) => {
      if (!dir) return;
      setBusy(true);
      try {
        const next = await ipc.invoke<VaultStatusLike>("vault_set_sync_excluded", { dir, on });
        setStatus(next);
        setError(null);
      } catch (e) {
        setError(toVaultError(e));
      } finally {
        setBusy(false);
      }
    },
    [dir, ipc],
  );

  return {
    status,
    git,
    // First load of the vault section; later reloads keep the last status.
    loading: Boolean(dir) && status === null && error === null,
    busy,
    error,
    reload: useCallback(() => void reload(), [reload]),
    setSyncExcluded,
  };
}
