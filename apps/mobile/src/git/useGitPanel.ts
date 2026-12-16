import { useCallback, useEffect, useRef, useState } from "react";

import type { Branches, GitState, Remotes, Status } from "@md/shared";

import { toVaultError, vaultIpc, type VaultErrorPayload } from "../lib/ipc";

/** Engine calls the git panel needs; injectable so tests mock IPC, not UI. */
export interface GitPanelDeps {
  state(dir: string): Promise<GitState>;
  branches(dir: string): Promise<Branches>;
  createBranch(dir: string, name: string): Promise<Branches>;
  switchBranch(dir: string, name: string): Promise<GitState>;
  remotes(dir: string): Promise<Remotes>;
  addRemote(dir: string, name: string, url: string): Promise<Remotes>;
  removeRemote(dir: string, name: string): Promise<Remotes>;
  renameRemote(dir: string, from: string, to: string): Promise<Remotes>;
  setPrimaryRemote(dir: string, name: string): Promise<Remotes>;
  /** The same pending check branch switching uses (dirty working tree). */
  pending(dir: string): Promise<boolean>;
}

const defaultDeps: GitPanelDeps = {
  state: (dir) => vaultIpc.invoke<GitState>("git_state_cmd", { dir }),
  branches: (dir) => vaultIpc.invoke<Branches>("git_branches", { dir }),
  createBranch: (dir, name) => vaultIpc.invoke<Branches>("git_branch_create", { dir, name }),
  switchBranch: (dir, name) => vaultIpc.invoke<GitState>("git_branch_switch", { dir, name }),
  remotes: (dir) => vaultIpc.invoke<Remotes>("git_remotes", { dir }),
  addRemote: (dir, name, url) => vaultIpc.invoke<Remotes>("git_remote_add", { dir, name, url }),
  removeRemote: (dir, name) => vaultIpc.invoke<Remotes>("git_remote_remove", { dir, name }),
  renameRemote: (dir, from, to) => vaultIpc.invoke<Remotes>("git_remote_rename", { dir, from, to }),
  setPrimaryRemote: (dir, name) =>
    vaultIpc.invoke<Remotes>("git_remote_set_primary", { dir, name }),
  pending: async (dir) => (await vaultIpc.invoke<Status>("vault_status", { dir })).pending,
};

export interface UseGitPanel {
  state: GitState | null;
  branches: Branches | null;
  remotes: Remotes | null;
  /** Working tree has uncommitted changes; switching is refused by the engine. */
  dirty: boolean;
  loading: boolean;
  busy: boolean;
  error: VaultErrorPayload | null;
  refresh(): void;
  createBranch(name: string): Promise<boolean>;
  switchBranch(name: string): Promise<boolean>;
  addRemote(name: string, url: string): Promise<boolean>;
  removeRemote(name: string): Promise<boolean>;
  renameRemote(from: string, to: string): Promise<boolean>;
  setPrimaryRemote(name: string): Promise<boolean>;
}

export function useGitPanel(dir: string, deps: GitPanelDeps = defaultDeps): UseGitPanel {
  const [state, setState] = useState<GitState | null>(null);
  const [branches, setBranches] = useState<Branches | null>(null);
  const [remotes, setRemotes] = useState<Remotes | null>(null);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(dir !== "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<VaultErrorPayload | null>(null);
  const [prevDir, setPrevDir] = useState(dir);
  const genRef = useRef(0);

  if (prevDir !== dir) {
    setPrevDir(dir);
    setState(null);
    setBranches(null);
    setRemotes(null);
    setDirty(false);
    setError(null);
    setLoading(dir !== "");
  }

  const load = useCallback(async () => {
    if (!dir) return;
    const gen = ++genRef.current;
    try {
      const [nextState, nextBranches, nextRemotes, pending] = await Promise.all([
        deps.state(dir),
        deps.branches(dir),
        deps.remotes(dir),
        deps.pending(dir),
      ]);
      if (gen !== genRef.current) return;
      setState(nextState);
      setBranches(nextBranches);
      setRemotes(nextRemotes);
      setDirty(pending);
      setError(null);
    } catch (e) {
      if (gen === genRef.current) setError(toVaultError(e));
    } finally {
      if (gen === genRef.current) setLoading(false);
    }
  }, [deps, dir]);

  useEffect(() => {
    void (async () => {
      await load();
    })();
    return () => {
      genRef.current += 1;
    };
  }, [load]);

  const refresh = useCallback(() => {
    setLoading(true);
    void load();
  }, [load]);

  const run = useCallback(
    async (action: () => Promise<void>): Promise<boolean> => {
      if (!dir) return false;
      setBusy(true);
      setError(null);
      try {
        await action();
        return true;
      } catch (e) {
        setError(toVaultError(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [dir],
  );

  const createBranch = useCallback(
    (name: string) =>
      run(async () => {
        setBranches(await deps.createBranch(dir, name));
      }),
    [deps, dir, run],
  );

  const switchBranch = useCallback(
    (name: string) =>
      run(async () => {
        setState(await deps.switchBranch(dir, name));
        setDirty(false);
        const [nextBranches, nextRemotes] = await Promise.all([
          deps.branches(dir),
          deps.remotes(dir),
        ]);
        setBranches(nextBranches);
        setRemotes(nextRemotes);
      }),
    [deps, dir, run],
  );

  const addRemote = useCallback(
    (name: string, url: string) =>
      run(async () => {
        setRemotes(await deps.addRemote(dir, name, url));
      }),
    [deps, dir, run],
  );

  const removeRemote = useCallback(
    (name: string) =>
      run(async () => {
        setRemotes(await deps.removeRemote(dir, name));
      }),
    [deps, dir, run],
  );

  const renameRemote = useCallback(
    (from: string, to: string) =>
      run(async () => {
        setRemotes(await deps.renameRemote(dir, from, to));
      }),
    [deps, dir, run],
  );

  const setPrimaryRemote = useCallback(
    (name: string) =>
      run(async () => {
        setRemotes(await deps.setPrimaryRemote(dir, name));
      }),
    [deps, dir, run],
  );

  return {
    state,
    branches,
    remotes,
    dirty,
    loading,
    busy,
    error,
    refresh,
    createBranch,
    switchBranch,
    addRemote,
    removeRemote,
    renameRemote,
    setPrimaryRemote,
  };
}
