import { useCallback, useEffect, useRef, useState } from "react";

import type { BrokenLink } from "@md/shared";

import { toVaultError, vaultIpc, type VaultEvent } from "../lib/ipc";
import { vaultManager } from "../lib/vaultManager";
import { classifyHref, type LinkAction } from "./links";

export type ModifiedState = "clean" | "modified" | "untracked";

export interface NoteReaderDeps {
  readNote(dir: string, path: string): Promise<string>;
  readBase(dir: string, path: string): Promise<string | null>;
  listNotes(dir: string): Promise<string[]>;
  brokenLinks(dir: string): Promise<BrokenLink[]>;
  readFileBytes(dir: string, path: string): Promise<string>;
  resolveDir(): Promise<string | null>;
  onVaultEvent(listener: (event: VaultEvent) => void): { remove(): void };
}

export const defaultNoteReaderDeps: NoteReaderDeps = {
  readNote: (dir, path) => vaultIpc.invoke<string>("note_read", { dir, path }),
  readBase: (dir, path) => vaultIpc.invoke<string | null>("note_base", { dir, path }),
  listNotes: (dir) => vaultIpc.invoke<string[]>("note_list", { dir }),
  brokenLinks: (dir) => vaultIpc.invoke<BrokenLink[]>("broken_links", { dir }),
  readFileBytes: (dir, path) => vaultIpc.invoke<string>("read_file_bytes", { dir, path }),
  resolveDir: () => vaultManager.reopenLastVault(),
  onVaultEvent: (listener) => vaultIpc.onVaultEvent(listener),
};

export function mimeOf(src: string): string {
  const clean = src.split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".jpg") || clean.endsWith(".jpeg")) return "image/jpeg";
  if (clean.endsWith(".gif")) return "image/gif";
  if (clean.endsWith(".svg")) return "image/svg+xml";
  if (clean.endsWith(".webp")) return "image/webp";
  if (clean.endsWith(".avif")) return "image/avif";
  if (clean.endsWith(".bmp")) return "image/bmp";
  return "application/octet-stream";
}

export async function resolveVaultImage(
  deps: Pick<NoteReaderDeps, "readFileBytes">,
  dir: string,
  src: string,
): Promise<string> {
  if (/^(https?:|data:|blob:)/i.test(src)) return src;
  const path = src.includes("%")
    ? (() => {
        try {
          return decodeURIComponent(src);
        } catch {
          return src;
        }
      })()
    : src;
  const bytes = await deps.readFileBytes(dir, path);
  return `data:${mimeOf(path)};base64,${bytes}`;
}

export interface UseNoteReader {
  dir: string;
  content: string | null;
  loading: boolean;
  error: string | null;
  modified: ModifiedState | null;
  notes: string[];
  brokenLinks: BrokenLink[] | null;
  linksLoading: boolean;
  linksError: string | null;
  linksAttempted: boolean;
  retry(): void;
  loadBrokenLinks(force?: boolean): void;
  resolveHref(href: string): LinkAction;
  resolveImage(src: string): Promise<string>;
}

export function useNoteReader(
  path: string,
  dirParam: string | undefined,
  deps: NoteReaderDeps = defaultNoteReaderDeps,
): UseNoteReader {
  const [dir, setDir] = useState(() => dirParam?.trim() ?? "");
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => path !== "");
  const [error, setError] = useState<string | null>(() =>
    path ? null : "[invalid-input] No note path given.",
  );
  const [modified, setModified] = useState<ModifiedState | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [brokenLinks, setBrokenLinks] = useState<BrokenLink[] | null>(null);
  const [linksLoading, setLinksLoading] = useState(false);
  const [linksError, setLinksError] = useState<string | null>(null);
  const [linksAttempted, setLinksAttempted] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);
  const genRef = useRef(0);

  const loadKey = `${path}\0${dirParam ?? ""}`;
  const [prevLoadKey, setPrevLoadKey] = useState(loadKey);
  if (prevLoadKey !== loadKey) {
    setPrevLoadKey(loadKey);
    setDir(dirParam?.trim() ?? "");
    setContent(null);
    setError(path ? null : "[invalid-input] No note path given.");
    setLoading(path !== "");
    setModified(null);
    setNotes([]);
    setBrokenLinks(null);
    setLinksError(null);
    setLinksAttempted(false);
  }

  const load = useCallback(async () => {
    const gen = ++genRef.current;
    if (!path) return;
    try {
      const resolvedDir = await (dirParam?.trim()
        ? Promise.resolve(dirParam.trim())
        : deps.resolveDir());
      if (gen !== genRef.current) return;
      if (!resolvedDir) {
        setError("[vault] No vault is open.");
        setLoading(false);
        return;
      }
      setDir(resolvedDir);
      const [noteResult, baseResult, listResult] = await Promise.allSettled([
        deps.readNote(resolvedDir, path),
        deps.readBase(resolvedDir, path),
        deps.listNotes(resolvedDir),
      ]);
      if (gen !== genRef.current) return;
      if (noteResult.status === "rejected") {
        const { code, message } = toVaultError(noteResult.reason);
        setError(`[${code}] ${message}`);
        setContent(null);
      } else {
        setError(null);
        setContent(noteResult.value);
        if (baseResult.status === "fulfilled") {
          setModified(
            baseResult.value === null
              ? "untracked"
              : baseResult.value === noteResult.value
                ? "clean"
                : "modified",
          );
        } else {
          setModified(null);
        }
      }
      if (listResult.status === "fulfilled") setNotes(listResult.value);
    } catch (e) {
      if (gen !== genRef.current) return;
      const { code, message } = toVaultError(e);
      setError(`[${code}] ${message}`);
    } finally {
      if (gen === genRef.current) setLoading(false);
    }
  }, [deps, dirParam, path]);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load, retrySeq]);

  useEffect(() => {
    const subscription = deps.onVaultEvent((event) => {
      if (event.type === "externalChanges" || event.type === "noteStale") {
        setBrokenLinks(null);
        setLinksAttempted(false);
        void load();
      }
    });
    return () => {
      genRef.current += 1;
      subscription.remove();
    };
  }, [deps, load]);

  const loadBrokenLinks = useCallback(
    (force = false) => {
      if (!dir || linksLoading || (linksAttempted && !force)) return;
      setLinksAttempted(true);
      setLinksLoading(true);
      setLinksError(null);
      void (async () => {
        try {
          setBrokenLinks(await deps.brokenLinks(dir));
        } catch (e) {
          const { code, message } = toVaultError(e);
          setLinksError(`[${code}] ${message}`);
          setBrokenLinks(null);
        } finally {
          setLinksLoading(false);
        }
      })();
    },
    [deps, dir, linksLoading, linksAttempted],
  );

  const resolveHref = useCallback(
    (href: string): LinkAction => classifyHref(href, path, notes),
    [path, notes],
  );

  const resolveImage = useCallback(
    (src: string): Promise<string> => resolveVaultImage(deps, dir, src),
    [deps, dir],
  );

  const retry = useCallback(() => {
    setLoading(true);
    setError(null);
    setRetrySeq((seq) => seq + 1);
  }, []);

  return {
    dir,
    content,
    loading,
    error,
    modified,
    notes,
    brokenLinks,
    linksLoading,
    linksError,
    linksAttempted,
    retry,
    loadBrokenLinks,
    resolveHref,
    resolveImage,
  };
}
