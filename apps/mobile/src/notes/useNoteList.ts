import { useCallback, useEffect, useRef, useState } from "react";

import { toVaultError, vaultIpc, type VaultEvent } from "../lib/ipc";
import { vaultManager } from "../lib/vaultManager";

export interface NoteListDeps {
  listNotes(dir: string): Promise<string[]>;
  openSession(dir: string): Promise<unknown>;
  onVaultEvent(listener: (event: VaultEvent) => void): { remove(): void };
}

const defaultDeps: NoteListDeps = {
  listNotes: (dir) => vaultManager.listNotes(dir),
  openSession: (dir) => vaultIpc.sessionOpen(dir),
  onVaultEvent: (listener) => vaultIpc.onVaultEvent(listener),
};

export interface UseNoteList {
  notes: string[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh(): void;
}

export function useNoteList(dir: string, deps: NoteListDeps = defaultDeps): UseNoteList {
  const [notes, setNotes] = useState<string[]>([]);
  const [loading, setLoading] = useState(() => dir !== "");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prevDir, setPrevDir] = useState(dir);
  const genRef = useRef(0);

  if (prevDir !== dir) {
    setPrevDir(dir);
    setNotes([]);
    setError(null);
    setLoading(dir !== "");
  }

  const fetchNotes = useCallback(async () => {
    if (!dir) return;
    const gen = ++genRef.current;
    try {
      const listed = await deps.listNotes(dir);
      if (gen !== genRef.current) return;
      setNotes(listed);
      setError(null);
    } catch (e) {
      if (gen !== genRef.current) return;
      const { code, message } = toVaultError(e);
      setError(`[${code}] ${message}`);
    } finally {
      if (gen === genRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [deps, dir]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    void fetchNotes();
  }, [fetchNotes]);

  useEffect(() => {
    if (!dir) return;
    const subscription = deps.onVaultEvent((event) => {
      if (event.type === "externalChanges") void fetchNotes();
    });
    void (async () => {
      await deps.openSession(dir).catch(() => undefined);
      await fetchNotes();
    })();
    return () => {
      genRef.current += 1;
      subscription.remove();
    };
  }, [deps, dir, fetchNotes]);

  return { notes, loading, refreshing, error, refresh };
}
