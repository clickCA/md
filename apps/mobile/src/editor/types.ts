/**
 * The Editor component interface the editor-feel spike (#130) sets out
 * to prove swappable — recorded in
 * `docs/adr/2026-12-15-expo-mobile-tauri-desktop.md` (Editor feel).
 * Both spike implementations (native `TextInput`, isolated WebView
 * CodeMirror) consume exactly this shape, and the spike screen holds
 * the only state, so switching implementations preserves the document
 * and selection without the shell noticing.
 *
 * Offsets (`selection`) are UTF-16 code-unit indexes — the same units
 * JS strings, RN `TextInput` selection events, CodeMirror positions
 * (CodeMirror counts UTF-16 units) and `md_parse_spans` all use.
 */
export interface EditorSelection {
  start: number;
  end: number;
}

export interface EditorProps {
  /** Full document text (controlled component). */
  value: string;
  /** Fired on every edit with the new full text + caret/range. */
  onChange(text: string, selection: EditorSelection): void;
  /**
   * Save hook: the host passes the base snapshot the document was
   * loaded from; the engine write is `note_write {path, content,
   * base}` and a `stale` refusal means the file moved under us
   * (REL-7). The host owns the save affordance (toolbar/button) and
   * calls this — editors never write themselves.
   */
  onSave(base: string): void;
  /** Controlled selection; omit for uncontrolled caret behaviour. */
  selection?: EditorSelection;
  onSelectionChange?(selection: EditorSelection): void;
  /** Platform autocorrect/IME suggestions; default platform behaviour. */
  autoCorrect?: boolean;
  accessibilityLabel?: string;
}
