import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Alert, AppState } from "react-native";

import { useNoteAutosave } from "@md/shared";

import { toVaultError, vaultIpc } from "../lib/ipc";
import { vaultManager } from "../lib/vaultManager";
import { initialSaveState, saveStateReducer } from "./saveState";

/** The engine calls the editor session needs; tests inject fakes. */
export interface NoteEditorDeps {
  resolveDir(): Promise<string | null>;
  readNote(dir: string, path: string): Promise<string>;
  writeNote(dir: string, path: string, content: string, base?: string): Promise<void>;
}

export const defaultNoteEditorDeps: NoteEditorDeps = {
  resolveDir: () => vaultManager.reopenLastVault(),
  readNote: (dir, path) => vaultIpc.invoke<string>("note_read", { dir, path }),
  writeNote: (dir, path, content, base) =>
    base === undefined
      ? vaultIpc.invoke<void>("note_write", { dir, path, content })
      : vaultIpc.invoke<void>("note_write", { dir, path, content, base }),
};

/**
 * Edit session for one note (#155): loads the document, feeds the
 * shared `useNoteAutosave` (700 ms debounced `note_write`), and keeps the
 * disk `base` for guarded saves (REL-7). A `stale` refusal blocks further
 * writes until the user reloads the disk version or deliberately
 * overwrites it; other failures surface and can be retried. Pending text
 * flushes when the app backgrounds (REL-1), on blur/back, and on unmount.
 *
 * The editor field is uncontrolled, so the buffer lives in refs and this
 * hook only re-renders on the autosave debounce, load, and save outcomes.
 */
export function useNoteEditor({
  path,
  dirParam,
  isNew,
  deps = defaultNoteEditorDeps,
}: {
  path: string;
  dirParam?: string;
  /** Creating a note: start empty, no disk base (the first save creates it). */
  isNew?: boolean;
  deps?: NoteEditorDeps;
}) {
  const [dir, setDir] = useState(dirParam?.trim() ?? "");
  const [doc, setDoc] = useState<string | null>(null);
  const [docKey, setDocKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, dispatch] = useReducer(saveStateReducer, initialSaveState);

  // Disk content the buffer was last reconciled with (`undefined` = the
  // note does not exist yet, so the first save writes without a base).
  const baseRef = useRef<string | undefined>(undefined);
  const savedRef = useRef("");
  const bufferRef = useRef("");
  // A stale refusal (or hard error) pauses writes until reconciliation.
  const blockedRef = useRef(false);
  // Leave-with-discard: the autosave flush on unmount must not resurrect it.
  const discardedRef = useRef(false);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const outcomeRef = useRef<"saved" | "stale" | "error" | "skipped" | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const resolved = dirParam?.trim() ? dirParam.trim() : await deps.resolveDir();
        if (cancelled) return;
        if (!resolved) {
          setLoadError("[vault] No vault is open.");
          return;
        }
        setDir(resolved);
        const content = isNew ? "" : await deps.readNote(resolved, path);
        if (cancelled) return;
        baseRef.current = isNew ? undefined : content;
        savedRef.current = isNew ? "" : content;
        bufferRef.current = isNew ? "" : content;
        setDoc(isNew ? "" : content);
        setLoadError(null);
        dispatch({ type: "reset" });
      } catch (e) {
        if (cancelled) return;
        const { code, message } = toVaultError(e);
        setLoadError(`[${code}] ${message}`);
        setDoc(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deps, dirParam, isNew, path]);

  /** Serialize writes so a later save always uses the base the earlier
      one left on disk. */
  const persist = useCallback(
    (content: string): Promise<void> => {
      if (discardedRef.current || blockedRef.current || doc === null) {
        return Promise.resolve();
      }
      if (content === savedRef.current) {
        outcomeRef.current = "skipped";
        return Promise.resolve();
      }
      const task = chainRef.current.then(async () => {
        if (discardedRef.current || blockedRef.current) return;
        if (content === savedRef.current) return;
        dispatch({ type: "saveStarted" });
        try {
          const base = baseRef.current;
          if (base === undefined) await deps.writeNote(dir, path, content);
          else await deps.writeNote(dir, path, content, base);
          baseRef.current = content;
          savedRef.current = content;
          outcomeRef.current = "saved";
          dispatch({ type: "saveSucceeded" });
        } catch (e) {
          const { code, message } = toVaultError(e);
          blockedRef.current = true;
          if (code === "stale") {
            outcomeRef.current = "stale";
            dispatch({ type: "stale" });
          } else {
            outcomeRef.current = "error";
            dispatch({ type: "saveFailed", error: `[${code}] ${message}` });
          }
        }
      });
      chainRef.current = task.catch(() => undefined);
      return task;
    },
    [deps, dir, doc, path],
  );

  const autosave = useNoteAutosave({
    path,
    onContent: (_path, content) => {
      if (discardedRef.current) return;
      if (content !== savedRef.current) dispatch({ type: "edit" });
    },
    onSave: (_path, content) => {
      void persist(content);
    },
  });
  const autosaveRef = useRef(autosave);
  useEffect(() => {
    autosaveRef.current = autosave;
  });

  // Android can kill a backgrounded app: land the pending autosave now
  // instead of waiting out the 700 ms debounce (REL-1).
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") autosaveRef.current.flush();
    });
    return () => subscription.remove();
  }, []);

  const onChange = (text: string) => {
    bufferRef.current = text;
    autosave.onChange(text);
  };

  const flush = () => autosave.flush();

  const confirmLeave = useCallback(
    (onLeave: () => void) => {
      const dirty = bufferRef.current !== savedRef.current;
      if (!dirty && saveState.status !== "saving") {
        onLeave();
        return;
      }
      Alert.alert("Unsaved changes", "Save this note before leaving?", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: () => {
            discardedRef.current = true;
            autosaveRef.current.flush();
            onLeave();
          },
        },
        {
          text: "Save",
          onPress: () => {
            autosaveRef.current.flush();
            void chainRef.current.then(() => {
              if (bufferRef.current === savedRef.current) onLeave();
            });
          },
        },
      ]);
    },
    [saveState.status],
  );

  const reload = useCallback(() => {
    void (async () => {
      try {
        const disk = await deps.readNote(dir, path);
        baseRef.current = disk;
        savedRef.current = disk;
        bufferRef.current = disk;
        blockedRef.current = false;
        setDoc(disk);
        setDocKey((key) => key + 1);
        dispatch({ type: "reset" });
      } catch (e) {
        const { code, message } = toVaultError(e);
        dispatch({ type: "saveFailed", error: `[${code}] ${message}` });
      }
    })();
  }, [deps, dir, path]);

  /** Keep mine: write the buffer unconditionally, then resume guarded saves. */
  const overwrite = useCallback(() => {
    blockedRef.current = false;
    void (async () => {
      dispatch({ type: "saveStarted" });
      try {
        await deps.writeNote(dir, path, bufferRef.current);
        baseRef.current = bufferRef.current;
        savedRef.current = bufferRef.current;
        outcomeRef.current = "saved";
        dispatch({ type: "saveSucceeded" });
      } catch (e) {
        const { code, message } = toVaultError(e);
        blockedRef.current = true;
        outcomeRef.current = "error";
        dispatch({ type: "saveFailed", error: `[${code}] ${message}` });
      }
    })();
  }, [deps, dir, path]);

  const retry = useCallback(() => {
    blockedRef.current = false;
    void persist(bufferRef.current);
  }, [persist]);

  return {
    dir,
    doc,
    docKey,
    loading,
    loadError,
    saveState,
    onChange,
    onSave: (_base: string) => autosave.flush(),
    flush,
    confirmLeave,
    reload,
    overwrite,
    retry,
  };
}
