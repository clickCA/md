/**
 * The Editor component interface (#130) — the contract the shell talks
 * to, whichever implementation sits behind it (native TextInput now,
 * isolated WebView CodeMirror in the spike, a styled native view
 * later). Recorded in docs/adr/2026-12-15-expo-mobile-tauri-desktop.md
 * under "Editor feel"; #155 implements the product editor behind it.
 *
 * Offsets are UTF-16 code-unit indices into `value` — the unit both
 * React Native's TextInput (`onSelectionChange`) and Android's
 * `BasicTextField` use, and the unit `md_parse_spans` reports
 * (`startUtf16`/`endUtf16`), so no conversion layer sits on the
 * typing path.
 */
export interface EditorSelection {
  start: number;
  end: number;
}

export interface EditorProps {
  /** Current document text (controlled). */
  value: string;
  /**
   * Fired for every user edit (and IME commit) with the new text and
   * the selection after the edit. Hosts use this for autosave
   * debounce and dirty tracking; implementations must not throttle
   * or coalesce edits themselves.
   */
  onChange(value: string, selection: EditorSelection): void;
  /**
   * Persist `value`. `base` is the text the editor was loaded with
   * (the caller's stale-save guard, mirroring `note_write`'s `base`
   * argument in vault-client): the host compares/rejects when the
   * file moved under the editor instead of silently overwriting.
   */
  onSave(value: string, base: string): void | Promise<void>;
  /**
   * Controlled selection. Hosts may set it (e.g. open-at-line,
   * search jump); implementations apply it without firing onChange.
   * When undefined the implementation owns the selection and only
   * reports it via `onChange`/`onSelectionChange`.
   */
  selection?: EditorSelection;
  /** Selection moved without a text change (cursor move, IME composing). */
  onSelectionChange?(selection: EditorSelection): void;
  /** Autofocus on mount. Defaults false in the spike (tap to type). */
  autoFocus?: boolean;
}
