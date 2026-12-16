import { useEffect, useRef } from "react";

export type AutosaveOptions = {
  /** Path of the note being edited; null disables saving. */
  path: string | null;
  /** Landing the latest buffer in React state (short debounce). */
  onContent: (path: string, content: string) => void;
  /** Persisting the latest buffer to disk (long debounce / flush). */
  onSave: (path: string, content: string) => void | Promise<void>;
};

/**
 * Debounced autosave for the note editor. The editor owns its content while
 * typing, so nothing round-trips through React on every keystroke: disk writes
 * debounce at 700 ms, React state at 250 ms, and `flush` writes the latest
 * buffer immediately (note switch, overlay open, unmount) so nothing is lost
 * and the UI never shows stale text for a note it just left.
 */
export function useNoteAutosave({ path, onContent, onSave }: AutosaveOptions) {
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<{ path: string; content: string } | null>(null);
  // Timers outlive the render that created them: read the latest callbacks
  // instead of whatever the closure captured.
  const callbacks = useRef({ onContent, onSave });
  useEffect(() => {
    callbacks.current = { onContent, onSave };
  });

  const flush = () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (stateTimer.current) {
      clearTimeout(stateTimer.current);
      stateTimer.current = null;
    }
    const p = pending.current;
    pending.current = null;
    if (p) {
      callbacks.current.onContent(p.path, p.content);
      void callbacks.current.onSave(p.path, p.content);
    }
  };

  useEffect(() => () => flush(), []);

  const onChange = (content: string) => {
    if (!path) return;
    pending.current = { path, content };
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 700);
    if (stateTimer.current) clearTimeout(stateTimer.current);
    stateTimer.current = setTimeout(() => callbacks.current.onContent(path, content), 250);
  };

  /** Latest unsaved buffer (the editor may be ahead of React state). */
  return { onChange, flush, pending };
}
