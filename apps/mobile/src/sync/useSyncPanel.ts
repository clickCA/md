import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import type { Conflict, Creds, GitState, Status, SyncResult } from "@md/shared";

import { loadCredentials, saveCredentials, type SyncCredentials } from "../lib/credentials";
import { toVaultError, vaultIpc, type VaultErrorPayload, type VaultEvent } from "../lib/ipc";
import { initialSyncJob, syncJobReducer, type SyncJob } from "./syncJob";

export interface SyncPanelDeps {
  openSession(dir: string): Promise<string>;
  closeSession(): Promise<void>;
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  sessionInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  onVaultEvent(listener: (event: VaultEvent) => void): { remove(): void };
  loadCredentials(): Promise<SyncCredentials | null>;
  saveCredentials(credentials: SyncCredentials): Promise<void>;
}

const defaultDeps: SyncPanelDeps = {
  openSession: (dir) => vaultIpc.sessionOpen(dir),
  closeSession: () => vaultIpc.sessionClose(),
  invoke: (command, args) => vaultIpc.invoke(command, args),
  sessionInvoke: (command, args) => vaultIpc.sessionInvoke(command, args),
  onVaultEvent: (listener) => vaultIpc.onVaultEvent(listener),
  loadCredentials: () => loadCredentials(),
  saveCredentials: (credentials) => saveCredentials(credentials),
};

export interface ConflictDiff {
  conflict: Conflict;
  winner: string;
  copy: string;
}

export interface UseSyncPanel {
  status: Status | null;
  gitState: GitState | null;
  sessionReady: boolean;
  loadingStatus: boolean;
  statusError: VaultErrorPayload | null;
  job: SyncJob;
  conflicts: Conflict[];
  authOpen: boolean;
  setAuthOpen(open: boolean): void;
  onSignIn(credentials: Creds): void;
  syncNow(): void;
  cancel(): void;
  togglingExcluded: boolean;
  toggleSyncExcluded(on: boolean): void;
  refresh(): void;
  diff: ConflictDiff | null;
  diffError: string | null;
  toggleDiff(conflict: Conflict): void;
}

export function useSyncPanel(dir: string, deps: SyncPanelDeps = defaultDeps): UseSyncPanel {
  const [status, setStatus] = useState<Status | null>(null);
  const [gitState, setGitState] = useState<GitState | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [statusError, setStatusError] = useState<VaultErrorPayload | null>(null);
  const [job, dispatch] = useReducer(syncJobReducer, initialSyncJob);
  const [authOpen, setAuthOpen] = useState(false);
  const [togglingExcluded, setTogglingExcluded] = useState(false);
  const [diff, setDiff] = useState<ConflictDiff | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const runRef = useRef<{ id: number; cancelled: boolean; done: boolean } | null>(null);
  const nextRunId = useRef(0);

  const loadStatus = useCallback(async () => {
    if (!dir) return;
    setLoadingStatus(true);
    try {
      const [next, git] = await Promise.all([
        deps.sessionInvoke<Status>("vault_status", {}),
        deps.invoke<GitState>("git_state_cmd", { dir }).catch(() => null),
      ]);
      setStatus(next);
      setGitState(git);
      setStatusError(null);
    } catch (e) {
      setStatusError(toVaultError(e));
    } finally {
      setLoadingStatus(false);
    }
  }, [deps, dir]);

  useEffect(() => {
    if (!dir) return;
    let cancelled = false;
    let subscription: { remove(): void } | null = null;
    void (async () => {
      try {
        await deps.openSession(dir);
        if (cancelled) return;
        setSessionReady(true);
        subscription = deps.onVaultEvent((event) => {
          const run = runRef.current;
          if (!run || run.cancelled) return;
          if (event.type === "syncPhase" && typeof event.phase === "string") {
            dispatch({ type: "progress", id: run.id, phase: event.phase });
          }
        });
        await loadStatus();
      } catch (e) {
        if (!cancelled) setStatusError(toVaultError(e));
      }
    })();
    return () => {
      cancelled = true;
      subscription?.remove();
      setSessionReady(false);
      runRef.current = null;
      void deps.closeSession().catch(() => undefined);
    };
  }, [deps, dir, loadStatus, sessionAttempt]);

  const syncNow = useCallback(() => {
    // One run at a time; the session is required for progress events.
    if (!sessionReady || (runRef.current && !runRef.current.done)) return;
    const id = ++nextRunId.current;
    runRef.current = { id, cancelled: false, done: false };
    dispatch({ type: "start", id, at: Date.now() });
    setAuthOpen(false);
    void (async () => {
      try {
        const credentials = await deps.loadCredentials().catch(() => null);
        const result = await deps.sessionInvoke<SyncResult>(
          "vault_sync",
          credentials ? { credentials } : {},
        );
        if (runRef.current?.id === id && !runRef.current.cancelled) {
          dispatch({ type: "success", id, result, at: Date.now() });
        }
      } catch (e) {
        const error = toVaultError(e);
        if (runRef.current?.id === id && !runRef.current.cancelled) {
          dispatch({
            type: "failure",
            id,
            code: error.code,
            message: error.message,
            at: Date.now(),
          });
          if (error.code === "auth") setAuthOpen(true);
        }
      } finally {
        if (runRef.current?.id === id) runRef.current.done = true;
        // Status is reloaded even after a cancel: the engine cycle is not
        // interruptible, so the panel reports what actually landed.
        await loadStatus().catch(() => undefined);
      }
    })();
  }, [deps, loadStatus, sessionReady]);

  const cancel = useCallback(() => {
    const run = runRef.current;
    if (!run || run.cancelled) return;
    run.cancelled = true;
    dispatch({ type: "cancel", id: run.id });
  }, []);

  const onSignIn = useCallback(
    (credentials: Creds) => {
      setAuthOpen(false);
      void (async () => {
        // SecureStore only; the retry reads the pair back per call.
        await deps.saveCredentials(credentials).catch(() => undefined);
        syncNow();
      })();
    },
    [deps, syncNow],
  );

  const toggleSyncExcluded = useCallback(
    (on: boolean) => {
      if (!dir) return;
      setTogglingExcluded(true);
      void (async () => {
        try {
          await deps.invoke("vault_set_sync_excluded", { dir, on });
        } catch (e) {
          setStatusError(toVaultError(e));
        } finally {
          setTogglingExcluded(false);
        }
        await loadStatus().catch(() => undefined);
      })();
    },
    [deps, dir, loadStatus],
  );

  const refresh = useCallback(() => {
    // A failed (or dead) session is reopened on refresh instead of leaving
    // the panel wedged until the screen remounts.
    if (!sessionReady) {
      setSessionAttempt((attempt) => attempt + 1);
      return;
    }
    void loadStatus();
  }, [loadStatus, sessionReady]);

  const toggleDiff = useCallback(
    (conflict: Conflict) => {
      if (diff?.conflict.conflictCopy === conflict.conflictCopy) {
        setDiff(null);
        return;
      }
      setDiffError(null);
      void (async () => {
        try {
          const [winner, copy] = await Promise.all([
            deps.invoke<string>("note_read", { dir, path: conflict.path }),
            deps.invoke<string>("note_read", { dir, path: conflict.conflictCopy }),
          ]);
          setDiff({ conflict, winner, copy });
        } catch (e) {
          setDiffError(toVaultError(e).message);
        }
      })();
    },
    [deps, dir, diff],
  );

  const conflicts = status
    ? status.conflicts
    : job.status === "succeeded"
      ? job.result.conflicts
      : [];

  return {
    status,
    gitState,
    sessionReady,
    loadingStatus,
    statusError,
    job,
    conflicts,
    authOpen,
    setAuthOpen,
    onSignIn,
    syncNow,
    cancel,
    togglingExcluded,
    toggleSyncExcluded,
    refresh,
    diff,
    diffError,
    toggleDiff,
  };
}
