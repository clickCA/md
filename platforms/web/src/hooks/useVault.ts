import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import type {
  Branches,
  BrokenLink,
  Creds,
  CommitInfo,
  GitState,
  HistoryEntry,
  Remotes,
  Status,
  SyncResult,
} from "../types";
import { errorMessage, isAuthError, isStale } from "../lib/ipc";
import { type VaultFile, fileName } from "../lib/vault";

export type SyncPhase = "idle" | "pulling" | "pushing" | "syncing";

export type SearchHit = { path: string; matches: { line: number; snippet: string }[] };

const baseName = (dir: string) => dir.split("/").filter(Boolean).pop() ?? dir;

/** Debounce window between the last edit and an automatic sync. */
const AUTOSYNC_DELAY_MS = 5_000;
const AUTOSYNC_KEY = "quire.autosync";

function readAutoSyncPref(): boolean {
  try {
    return localStorage.getItem(AUTOSYNC_KEY) !== "0";
  } catch {
    return true;
  }
}

export function useVault(dir: string) {
  const [status, setStatus] = useState<Status | null>(null);
  const [gitState, setGitState] = useState<GitState | null>(null);
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncPhase>("idle");
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [creds, setCreds] = useState<Creds | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [autoSync, setAutoSyncState] = useState<boolean>(readAutoSyncPref);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);

  const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncingRef = useRef(false);
  /** Notes with in-memory edits that may not be on disk yet. */
  const dirtyRef = useRef<Set<string>>(new Set());
  /** Last-known disk content per note — the `base` a guarded save checks
      against so a stale buffer refuses instead of clobbering (REL-7). */
  const diskRef = useRef<Map<string, string>>(new Map());
  /** Notes whose save was refused because the disk moved under the buffer. */
  const [staleNotes, setStaleNotes] = useState<ReadonlySet<string>>(new Set());
  /** Mirror of `files` for async merges — avoids stale closures. */
  const filesRef = useRef(files);
  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  /** Monotonic refresh generation: drop late responses from a previous
   *  vault after a switch (BUG-12 vault-switch race). */
  const genRef = useRef(0);

  /** Mirror of the values async triggers need — avoids stale closures. */
  const ctxRef = useRef({ dir, creds, autoSync, hasRemote: false });
  useEffect(() => {
    ctxRef.current = { dir, creds, autoSync, hasRemote: !!gitState?.remoteUrl };
  }, [dir, creds, autoSync, gitState]);

  const setAutoSync = useCallback((on: boolean) => {
    setAutoSyncState(on);
    try {
      localStorage.setItem(AUTOSYNC_KEY, on ? "1" : "0");
    } catch {
      /* private mode — session-only */
    }
  }, []);

  const run = useCallback(
    async <T>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
      setBusy(true);
      setError(null);
      try {
        return await fn();
      } catch (e) {
        setError(`${label}: ${errorMessage(e)}`);
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  /** Reload the whole vault: notes, contents, per-note git status. */
  const refresh = useCallback(
    async (d: string = dir) => {
      const gen = ++genRef.current;
      // One bulk command instead of a note_list + note_statuses +
      // note_read×N + note_base×M fan-out — every IPC re-opens the vault.
      const [notes, s, gs] = await Promise.all([
        invoke<{ path: string; content: string; committed: string | null }[]>("note_snapshot", {
          dir: d,
        }).catch(() => []),
        invoke<Status>("vault_status", { dir: d }),
        invoke<GitState>("git_state_cmd", { dir: d }).catch(() => null),
      ]);
      if (gen !== genRef.current) return; // superseded by a newer refresh/vault switch
      // Dirty notes keep their in-memory buffer: typing can now overlap a
      // background sync+refresh, and adopting stale disk content would
      // revert the editor mid-keystroke. The pending save re-lands on disk
      // and the next sync picks it up.
      const dirty = dirtyRef.current;
      const loaded = notes.map(({ path, content, committed }) => {
        if (dirty.has(path)) {
          const prev = filesRef.current.find((f) => f.path === path);
          if (prev) return prev;
        }
        return { path, content, committed };
      });
      // Track last-known disk content for guarded saves; a note with an
      // in-flight buffer keeps its previous known disk state.
      const disk = diskRef.current;
      for (const { path, content } of notes) {
        if (!dirty.has(path)) disk.set(path, content);
      }
      setFiles(loaded);
      setStatus(s);
      setGitState(gs);
      setActive((prev) => (prev && loaded.some((f) => f.path === prev) ? prev : null));
    },
    [dir],
  );

  useEffect(() => {
    setActive(null);
    dirtyRef.current.clear();
    diskRef.current.clear();
    setStaleNotes(new Set());
    if (!dir) return;
    void run("open", () => refresh(dir));
    // oxlint-disable-next-line react/exhaustive-deps
  }, [dir]);

  const activeFile = useMemo(() => files.find((f) => f.path === active) ?? null, [files, active]);

  /** Latest refresh for async triggers — avoids stale closures without TDZ. */
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  /**
   * Automatic, non-intrusive sync (the "immediate sync when the app is
   * active" promise). Never opens dialogs, never sets the global error —
   * failures land in lastSyncError for the git panel to surface. Auth
   * failures stay equally quiet: the user still has the manual button and
   * the credentials dialog; auto-sync must not nag.
   */
  const autoSyncNow = useCallback(async () => {
    const ctx = ctxRef.current;
    if (!ctx.autoSync || !ctx.hasRemote || !ctx.dir || syncingRef.current) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    syncingRef.current = true;
    setSync("syncing");
    try {
      const r = await invoke<SyncResult>("vault_sync", {
        dir: ctx.dir,
        credentials: ctx.creds,
      });
      setSyncResult(r);
      setLastSyncError(null);
      await refreshRef.current(ctx.dir);
    } catch (e) {
      if (!isAuthError(e)) setLastSyncError(errorMessage(e));
    } finally {
      syncingRef.current = false;
      setSync("idle");
    }
  }, []);

  /** Debounced trigger — used after every note mutation. */
  const scheduleAutoSync = useCallback(
    (delay: number = AUTOSYNC_DELAY_MS) => {
      if (autoTimer.current) clearTimeout(autoTimer.current);
      autoTimer.current = setTimeout(() => {
        autoTimer.current = null;
        void autoSyncNow();
      }, delay);
    },
    [autoSyncNow],
  );

  // Sync when the app becomes active again (regained focus / re-shown).
  useEffect(() => {
    const onActive = () => {
      if (document.visibilityState === "visible") void autoSyncNow();
    };
    document.addEventListener("visibilitychange", onActive);
    window.addEventListener("focus", onActive);
    return () => {
      document.removeEventListener("visibilitychange", onActive);
      window.removeEventListener("focus", onActive);
    };
  }, [autoSyncNow]);

  // Don't leak a pending timer across vault switches or unmount.
  useEffect(
    () => () => {
      if (autoTimer.current) clearTimeout(autoTimer.current);
    },
    [],
  );

  const changes = useMemo(
    () => files.filter((f) => f.committed === null || f.content !== f.committed),
    [files],
  );

  const open = useCallback((path: string) => {
    setActive(path);
  }, []);

  const setContent = useCallback((path: string, content: string) => {
    dirtyRef.current.add(path);
    setFiles((prev) => prev.map((f) => (f.path === path ? { ...f, content } : f)));
  }, []);

  const writeNote = useCallback(
    async (path: string, content: string) =>
      run("write", async () => {
        const base = diskRef.current.get(path);
        try {
          await invoke(
            "note_write",
            base === undefined ? { dir, path, content } : { dir, path, content, base },
          );
        } catch (e) {
          if (isStale(e)) {
            // The disk moved under this buffer (external editor, another
            // clone): keep the user's text dirty and surface the conflict —
            // never clobber, and never nag the global error box (REL-7).
            dirtyRef.current.add(path);
            setStaleNotes((prev) => new Set(prev).add(path));
            return;
          }
          throw e;
        }
        diskRef.current.set(path, content);
        dirtyRef.current.delete(path);
        setStaleNotes((prev) => {
          if (!prev.has(path)) return prev;
          const next = new Set(prev);
          next.delete(path);
          return next;
        });
        scheduleAutoSync();
      }),
    [dir, run, scheduleAutoSync],
  );

  /** Resolve a refused save: keep the user's buffer (deliberate overwrite,
      sent without `base`) or adopt the disk version (drop the buffer).
      `buffer` is the freshest editor text for keep-mine; falls back to the
      last content React state saw. */
  const resolveStale = useCallback(
    (path: string, keepMine: boolean, buffer?: string) =>
      run("write", async () => {
        if (keepMine) {
          const content = buffer ?? filesRef.current.find((f) => f.path === path)?.content;
          if (content === undefined) return;
          await invoke("note_write", { dir, path, content });
          diskRef.current.set(path, content);
          dirtyRef.current.delete(path);
          scheduleAutoSync();
        } else {
          dirtyRef.current.delete(path);
          await refreshRef.current(dir);
        }
        setStaleNotes((prev) => {
          const next = new Set(prev);
          next.delete(path);
          return next;
        });
      }),
    [dir, run, refreshRef, scheduleAutoSync],
  );

  const createNote = useCallback(
    async (rawName?: string) => {
      const taken = new Set(files.map((f) => f.path));
      let path: string;
      if (rawName && rawName.trim()) {
        const base = rawName.trim().replace(/\.md$/, "");
        path = `${base}.md`;
        let n = 2;
        while (taken.has(path)) path = `${base} ${n++}.md`;
      } else {
        let n = 1;
        const names = new Set(files.map((f) => fileName(f.path)));
        while (names.has(`Untitled ${n}`)) n++;
        path = `Untitled ${n}.md`;
      }
      await run("create", async () => {
        await invoke("note_write", { dir, path, content: `# ${fileName(path)}\n\n` });
        await refresh();
        setActive(path);
        scheduleAutoSync();
      });
    },
    [dir, files, run, refresh, scheduleAutoSync],
  );

  const createFolder = useCallback(
    async (name: string) => {
      await run("folder", async () => {
        await invoke("folder_create", { dir, path: name });
      });
    },
    [dir, run],
  );

  const deleteNote = useCallback(
    async (path: string) => {
      await run("delete", async () => {
        await invoke("note_delete", { dir, path });
        dirtyRef.current.delete(path);
        if (active === path) setActive(null);
        await refresh();
        scheduleAutoSync();
      });
    },
    [dir, run, active, refresh, scheduleAutoSync],
  );

  /** Reveal a note in the OS file manager (context menu action). */
  const revealNote = useCallback(
    async (path: string) =>
      run("reveal", async () => {
        const abs = await invoke<string>("vault_path", { dir, path });
        await revealItemInDir(abs);
      }),
    [dir, run],
  );

  const moveNote = useCallback(
    async (from: string, toFolder: string) => {
      const name = from.split("/").pop()!;
      const to = toFolder ? `${toFolder}/${name}` : name;
      if (to === from) return;
      await run("move", async () => {
        await invoke("note_move", { dir, from, to });
        // snapshot: the loop mutates the Set (delete + add), so iterate a copy
        // oxlint-disable-next-line unicorn/no-useless-spread
        for (const p of [...dirtyRef.current]) {
          if (p === from) {
            dirtyRef.current.delete(p);
            dirtyRef.current.add(to);
          } else if (p.startsWith(`${from}/`)) {
            dirtyRef.current.delete(p);
            dirtyRef.current.add(to + p.slice(from.length));
          }
        }
        setFiles((prev) =>
          prev.map((f) => ({
            ...f,
            path:
              f.path === from
                ? to
                : f.path.startsWith(`${from}/`)
                  ? to + f.path.slice(from.length)
                  : f.path,
          })),
        );
        setActive((prev) => (prev === from ? to : prev));
        await refresh();
        scheduleAutoSync();
      });
    },
    [dir, run, refresh, scheduleAutoSync],
  );

  const syncNow = useCallback(
    async (c?: Creds | null) => {
      setSync("syncing");
      await run("sync", async () => {
        try {
          const r = await invoke<SyncResult>("vault_sync", { dir, credentials: c ?? creds });
          setSyncResult(r);
          setLastSyncError(null);
        } catch (e) {
          if (isAuthError(e)) {
            setAuthOpen(true);
            return;
          }
          throw e;
        }
        await refresh();
      });
      setSync("idle");
    },
    [dir, run, refresh, creds],
  );

  const gitAction = useCallback(
    async (action: string) => {
      setSync(action === "push" ? "pushing" : "pulling");
      await run(action, async () => {
        try {
          await invoke("git_action", { dir, action, credentials: creds });
        } catch (e) {
          if (isAuthError(e)) {
            setAuthOpen(true);
            return;
          }
          throw e;
        }
        await refresh();
      });
      setSync("idle");
    },
    [dir, run, refresh, creds],
  );

  const search = useCallback(
    async (query: string): Promise<SearchHit[]> => {
      const q = query.trim();
      if (!q) return [];
      try {
        return await invoke<SearchHit[]>("search_notes", { dir, query: q });
      } catch {
        return [];
      }
    },
    [dir],
  );

  /** Path-aware history of one note (follows renames), newest first. */
  const noteHistory = useCallback(
    async (path: string, limit = 50): Promise<HistoryEntry[]> => {
      try {
        return await invoke<HistoryEntry[]>("note_history", { dir, path, limit });
      } catch {
        return [];
      }
    },
    [dir],
  );

  /** Vault-wide commit history, newest first. */
  const vaultHistory = useCallback(
    async (limit = 50): Promise<CommitInfo[]> => {
      try {
        return await invoke<CommitInfo[]>("vault_history", { dir, limit });
      } catch {
        return [];
      }
    },
    [dir],
  );

  /** Read-only content of one note-history entry. */
  const noteRevision = useCallback(
    async (entry: HistoryEntry): Promise<string | null> => {
      try {
        const r = await invoke<{ content: string }>("note_revision", {
          dir,
          path: entry.path,
          oid: entry.oid,
          change: entry.change,
        });
        return r.content;
      } catch {
        return null;
      }
    },
    [dir],
  );

  /** Restore a note revision (resurrects deleted notes). Normal forward
      change: lands as a pending edit, then flows through the usual sync. */
  const restoreNote = useCallback(
    async (entry: HistoryEntry) => {
      await run("restore", async () => {
        await invoke("note_restore", {
          dir,
          path: entry.path,
          oid: entry.oid,
          change: entry.change,
        });
        dirtyRef.current.delete(entry.path);
        // Restored (possibly resurrected) notes re-enter the file tree.
        await refresh();
        scheduleAutoSync();
      });
    },
    [dir, run, refresh, scheduleAutoSync],
  );

  /** Vault-level snapshot restore: every note present at the revision is
      written back; later notes stay. Also a normal forward change. */
  const restoreSnapshot = useCallback(
    async (oid: string) => {
      await run("restore snapshot", async () => {
        await invoke("vault_restore", { dir, oid });
        await refresh();
        scheduleAutoSync();
      });
    },
    [dir, run, refresh, scheduleAutoSync],
  );

  /** Broken internal links across the visible notes. */
  const brokenLinks = useCallback(async (): Promise<BrokenLink[]> => {
    try {
      return await invoke<BrokenLink[]>("broken_links", { dir });
    } catch {
      return [];
    }
  }, [dir]);

  /** All configured remotes with per-remote relations. */
  const loadRemotes = useCallback(async (): Promise<Remotes> => {
    try {
      return await invoke<Remotes>("git_remotes", { dir });
    } catch {
      return { primary: "origin", remotes: [] };
    }
  }, [dir]);

  const remoteAdd = useCallback(
    async (name: string, url: string) => {
      await run("add remote", () => invoke("git_remote_add", { dir, name, url }));
    },
    [dir, run],
  );

  const remoteRemove = useCallback(
    async (name: string) => {
      await run("remove remote", () => invoke("git_remote_remove", { dir, name }));
    },
    [dir, run],
  );

  const remoteRename = useCallback(
    async (from: string, to: string) => {
      await run("rename remote", () => invoke("git_remote_rename", { dir, from, to }));
    },
    [dir, run],
  );

  const remoteSetPrimary = useCallback(
    async (name: string) => {
      await run("set primary remote", async () => {
        await invoke("git_remote_set_primary", { dir, name });
        await refresh();
      });
    },
    [dir, run, refresh],
  );

  /** Sync against a specific remote: fetch + merge from it, push the
      result to the primary push target. */
  const syncFrom = useCallback(
    async (remote: string) => {
      setSync("syncing");
      await run(`sync from ${remote}`, async () => {
        try {
          await invoke("vault_sync_from", { dir, remote, credentials: creds });
          setLastSyncError(null);
        } catch (e) {
          if (isAuthError(e)) {
            setAuthOpen(true);
            return;
          }
          throw e;
        }
        await refresh();
      });
      setSync("idle");
    },
    [dir, run, refresh, creds],
  );
  /** Toggle selective sync (device-local): excluded files in or out of sync. */
  const setSyncExcluded = useCallback(
    async (on: boolean) => {
      await run("toggle selective sync", async () => {
        await invoke("vault_set_sync_excluded", { dir, on });
        await refresh();
      });
    },
    [dir, run, refresh],
  );

  /** Local branches of the vault. */
  const loadBranches = useCallback(async (): Promise<Branches> => {
    try {
      return await invoke<Branches>("git_branches", { dir });
    } catch {
      return { current: "main", branches: [] };
    }
  }, [dir]);

  /** Create a branch at the current head (never switches). */
  const createBranch = useCallback(
    async (name: string) => {
      await run("create branch", () => invoke("git_branch_create", { dir, name }));
    },
    [dir, run],
  );

  /** Switch branches (refused while dirty — nothing is ever lost). The
      whole file tree changes: refresh everything afterwards. */
  const switchBranch = useCallback(
    async (name: string) => {
      await run("switch branch", async () => {
        await invoke("git_branch_switch", { dir, name });
        dirtyRef.current.clear();
        await refresh();
      });
    },
    [dir, run, refresh],
  );

  const onSignIn = useCallback(
    (c: Creds) => {
      setCreds(c);
      void syncNow(c);
    },
    [syncNow],
  );

  return {
    dir,
    name: baseName(dir),
    status,
    gitState,
    files,
    active,
    activeFile,
    changes,
    busy,
    error,
    sync,
    syncResult,
    authOpen,
    setAuthOpen,
    onSignIn,
    setError,
    open,
    setContent,
    writeNote,
    resolveStale,
    staleNotes,
    createNote,
    createFolder,
    deleteNote,
    revealNote,
    moveNote,
    syncNow,
    gitAction,
    search,
    noteHistory,
    vaultHistory,
    noteRevision,
    restoreNote,
    restoreSnapshot,
    setSyncExcluded,
    brokenLinks,
    loadRemotes,
    remoteAdd,
    remoteRemove,
    remoteRename,
    remoteSetPrimary,
    syncFrom,
    loadBranches,
    createBranch,
    switchBranch,
    refresh,
    run,
    autoSync,
    setAutoSync,
    lastSyncError,
  };
}

export type Vault = ReturnType<typeof useVault>;
