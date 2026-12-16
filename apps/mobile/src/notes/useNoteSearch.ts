import { useEffect, useState } from "react";

import type { SearchHit } from "@md/shared";

import { toVaultError } from "../lib/ipc";
import { vaultManager } from "../lib/vaultManager";

export const SEARCH_DEBOUNCE_MS = 180;

export interface NoteSearchDeps {
  searchNotes(dir: string, query: string): Promise<SearchHit[]>;
}

const defaultDeps: NoteSearchDeps = {
  searchNotes: (dir, query) => vaultManager.searchNotes(dir, query),
};

export interface UseNoteSearch {
  query: string;
  setQuery(query: string): void;
  hits: SearchHit[];
  loading: boolean;
  error: string | null;
  durationMs: number | null;
}

export function useNoteSearch(dir: string, deps: NoteSearchDeps = defaultDeps): UseNoteSearch {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{
    q: string;
    hits: SearchHit[];
    durationMs: number;
  } | null>(null);
  const [failure, setFailure] = useState<{ q: string; error: string } | null>(null);
  const q = query.trim();
  const searchNotes = deps.searchNotes;
  // Keyed by query so a stale result can never render under a newer query.
  const hits = result && result.q === q ? result.hits : [];
  const error = failure && failure.q === q ? failure.error : null;
  const durationMs = result && result.q === q ? result.durationMs : null;
  const loading = q !== "" && !error && (!result || result.q !== q);

  useEffect(() => {
    if (!q || !dir) return;
    let cancelled = false;
    const t = setTimeout(() => {
      const started = Date.now();
      void searchNotes(dir, q)
        .then((r) => {
          if (cancelled) return;
          const elapsed = Math.max(0, Date.now() - started);
          console.log(`[md-search] search_notes in ${elapsed}ms (${r.length} hits)`);
          setFailure(null);
          setResult({ q, hits: r, durationMs: elapsed });
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          const elapsed = Math.max(0, Date.now() - started);
          const { code, message } = toVaultError(e);
          setResult({ q, hits: [], durationMs: elapsed });
          setFailure({ q, error: `[${code}] ${message}` });
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, dir, searchNotes]);

  return { query, setQuery, hits, loading, error, durationMs };
}
