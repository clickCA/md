import { useCallback, useEffect, useRef, useState } from "react";

import type { CommitInfo, HistoryEntry } from "@md/shared";

import { toVaultError, vaultIpc, type VaultErrorPayload } from "../lib/ipc";

export type HistoryScope = "note" | "vault";

export interface HistoryDeps {
  noteHistory(dir: string, path: string, limit?: number): Promise<HistoryEntry[]>;
  vaultHistory(dir: string, limit?: number): Promise<CommitInfo[]>;
  noteRevision(dir: string, entry: HistoryEntry): Promise<string>;
  readCurrent(dir: string, path: string): Promise<string>;
  restoreNote(dir: string, entry: HistoryEntry): Promise<void>;
  restoreVault(dir: string, oid: string): Promise<void>;
}

const defaultDeps: HistoryDeps = {
  noteHistory: (dir, path, limit = 50) =>
    vaultIpc.invoke<HistoryEntry[]>("note_history", { dir, path, limit }),
  vaultHistory: (dir, limit = 50) => vaultIpc.invoke<CommitInfo[]>("vault_history", { dir, limit }),
  noteRevision: async (dir, entry) => {
    const r = await vaultIpc.invoke<{ content: string }>("note_revision", {
      dir,
      path: entry.path,
      oid: entry.oid,
      change: entry.change,
    });
    return r.content;
  },
  readCurrent: (dir, path) => vaultIpc.invoke<string>("note_read", { dir, path }),
  restoreNote: (dir, entry) =>
    vaultIpc.invoke("note_restore", {
      dir,
      path: entry.path,
      oid: entry.oid,
      change: entry.change,
    }),
  restoreVault: (dir, oid) => vaultIpc.invoke("vault_restore", { dir, oid }),
};

export interface UseHistory {
  scope: HistoryScope;
  setScope(scope: HistoryScope): void;
  entries: HistoryEntry[];
  commits: CommitInfo[];
  loading: boolean;
  error: VaultErrorPayload | null;
  notice: string | null;
  selected: HistoryEntry | null;
  revisionContent: string | null;
  currentContent: string | null;
  revisionLoading: boolean;
  restoring: boolean;
  refresh(): void;
  openRevision(entry: HistoryEntry): void;
  closeRevision(): void;
  restoreSelected(): Promise<boolean>;
  restoreSnapshot(oid: string): Promise<boolean>;
}

export function useHistory(
  dir: string,
  path: string | null,
  deps: HistoryDeps = defaultDeps,
): UseHistory {
  const [scope, setScopeState] = useState<HistoryScope>(path ? "note" : "vault");
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [commits, setCommits] = useState<CommitInfo[]>([]);
  const [loading, setLoading] = useState(() => dir !== "");
  const [error, setError] = useState<VaultErrorPayload | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<HistoryEntry | null>(null);
  const [revisionContent, setRevisionContent] = useState<string | null>(null);
  const [currentContent, setCurrentContent] = useState<string | null>(null);
  const [revisionLoading, setRevisionLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [prevKey, setPrevKey] = useState(`${dir}\0${path ?? ""}`);
  const genRef = useRef(0);

  const key = `${dir}\0${path ?? ""}`;
  if (prevKey !== key) {
    setPrevKey(key);
    setEntries([]);
    setCommits([]);
    setError(null);
    setNotice(null);
    setSelected(null);
    setRevisionContent(null);
    setCurrentContent(null);
    setScopeState(path ? "note" : "vault");
    setLoading(dir !== "");
  }

  const load = useCallback(async () => {
    if (!dir) return;
    if (scope === "note" && !path) return;
    const gen = ++genRef.current;
    try {
      if (scope === "note" && path) {
        const listed = await deps.noteHistory(dir, path);
        if (gen !== genRef.current) return;
        setEntries(listed);
      } else {
        const listed = await deps.vaultHistory(dir);
        if (gen !== genRef.current) return;
        setCommits(listed);
      }
      if (gen === genRef.current) setError(null);
    } catch (e) {
      if (gen === genRef.current) setError(toVaultError(e));
    } finally {
      if (gen === genRef.current) setLoading(false);
    }
  }, [deps, dir, path, scope]);

  useEffect(() => {
    void (async () => {
      await load();
    })();
    return () => {
      genRef.current += 1;
    };
  }, [load]);

  const setScope = useCallback(
    (next: HistoryScope) => {
      if (next === "note" && !path) return;
      setLoading(true);
      setScopeState(next);
    },
    [path],
  );

  const refresh = useCallback(() => {
    setLoading(true);
    void load();
  }, [load]);

  const openRevision = useCallback(
    (entry: HistoryEntry) => {
      setSelected(entry);
      setRevisionContent(null);
      setCurrentContent(null);
      setError(null);
      setNotice(null);
      setRevisionLoading(true);
      void (async () => {
        try {
          const revision = await deps.noteRevision(dir, entry);
          // A deleted note has no current text to read.
          const current = await deps.readCurrent(dir, path ?? entry.path).catch(() => "");
          setRevisionContent(revision);
          setCurrentContent(current);
        } catch (e) {
          setError(toVaultError(e));
        } finally {
          setRevisionLoading(false);
        }
      })();
    },
    [deps, dir, path],
  );

  const closeRevision = useCallback(() => {
    setSelected(null);
    setRevisionContent(null);
    setCurrentContent(null);
    setRevisionLoading(false);
  }, []);

  const restoreSelected = useCallback(async (): Promise<boolean> => {
    if (!selected || !dir) return false;
    setRestoring(true);
    setError(null);
    try {
      await deps.restoreNote(dir, selected);
    } catch (e) {
      setError(toVaultError(e));
      setRestoring(false);
      return false;
    }
    setRestoring(false);
    setNotice(`Restored ${selected.path} from ${selected.oid.slice(0, 7)}.`);
    setSelected(null);
    setRevisionContent(null);
    setCurrentContent(null);
    await load();
    return true;
  }, [deps, dir, load, selected]);

  const restoreSnapshot = useCallback(
    async (oid: string): Promise<boolean> => {
      if (!dir) return false;
      setRestoring(true);
      setError(null);
      try {
        await deps.restoreVault(dir, oid);
      } catch (e) {
        setError(toVaultError(e));
        setRestoring(false);
        return false;
      }
      setRestoring(false);
      setNotice(`Vault restored to ${oid.slice(0, 7)}.`);
      await load();
      return true;
    },
    [deps, dir, load],
  );

  return {
    scope,
    setScope,
    entries,
    commits,
    loading,
    error,
    notice,
    selected,
    revisionContent,
    currentContent,
    revisionLoading,
    restoring,
    refresh,
    openRevision,
    closeRevision,
    restoreSelected,
    restoreSnapshot,
  };
}
