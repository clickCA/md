import type { TextEdit } from "./format";

/** The `[[query` run the caret sits in: replace `[start, end)` to insert. */
export interface WikilinkContext {
  start: number;
  end: number;
  query: string;
}

export interface NoteSuggestion {
  path: string;
  title: string;
}

export const SUGGESTION_LIMIT = 8;

function clampCaret(text: string, caret: number): number {
  return Math.max(0, Math.min(caret, text.length));
}

export function wikilinkContextAt(text: string, caret: number): WikilinkContext | null {
  const pos = clampCaret(text, caret);
  const open = text.lastIndexOf("[[", pos);
  if (open === -1) return null;
  const between = text.slice(open + 2, pos);
  if (between.includes("[") || /[\n\]]/.test(between)) return null;
  return { start: open, end: pos, query: between.split("|")[0] };
}

export function noteTitle(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.md$/i, "");
}

export function wikilinkTarget(path: string): string {
  return path.replace(/\.md$/i, "");
}

function score(path: string, query: string): number | null {
  if (!query) return 0;
  const title = noteTitle(path).toLowerCase();
  const full = path.toLowerCase();
  if (title === query) return 4;
  if (title.startsWith(query)) return 3;
  if (title.includes(query)) return 2;
  if (full.includes(query)) return 1;
  return null;
}

export function filterNoteSuggestions(
  notes: string[],
  query: string,
  limit = SUGGESTION_LIMIT,
): NoteSuggestion[] {
  const q = query.trim().toLowerCase();
  const hits: { path: string; title: string; rank: number }[] = [];
  for (const path of notes) {
    const rank = score(path, q);
    if (rank === null) continue;
    hits.push({ path, title: noteTitle(path), rank });
  }
  hits.sort(
    (a, b) =>
      b.rank - a.rank ||
      a.title.length - b.title.length ||
      a.path.length - b.path.length ||
      a.path.localeCompare(b.path),
  );
  return hits.slice(0, limit).map(({ path, title }) => ({ path, title }));
}

export function insertWikilink(text: string, context: WikilinkContext, target: string): TextEdit {
  const link = `[[${wikilinkTarget(target)}]]`;
  const after = text.slice(context.end).startsWith("]]") ? context.end + 2 : context.end;
  const next = text.slice(0, context.start) + link + text.slice(after);
  const caret = context.start + link.length;
  return { text: next, selection: { start: caret, end: caret } };
}

export interface WikilinkState {
  context: WikilinkContext | null;
  suggestions: NoteSuggestion[];
  activeIndex: number;
  dismissed: boolean;
}

export const initialWikilinkState: WikilinkState = {
  context: null,
  suggestions: [],
  activeIndex: 0,
  dismissed: false,
};

export type WikilinkEvent =
  | { type: "text"; text: string; caret: number; notes: string[]; limit?: number }
  | { type: "move"; delta: number }
  | { type: "dismiss" };

export function wikilinkReducer(state: WikilinkState, event: WikilinkEvent): WikilinkState {
  switch (event.type) {
    case "text": {
      const context = wikilinkContextAt(event.text, event.caret);
      if (!context) return initialWikilinkState;
      const dismissed = state.dismissed && state.context?.start === context.start;
      const suggestions = dismissed
        ? []
        : filterNoteSuggestions(event.notes, context.query, event.limit);
      const activeIndex = Math.min(state.activeIndex, Math.max(0, suggestions.length - 1));
      return { context, suggestions, activeIndex, dismissed };
    }
    case "move": {
      const count = state.suggestions.length;
      if (count === 0) return state;
      const activeIndex = (((state.activeIndex + event.delta) % count) + count) % count;
      return { ...state, activeIndex };
    }
    case "dismiss":
      return { ...state, dismissed: true, suggestions: [], activeIndex: 0 };
  }
}
