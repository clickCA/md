import { useCallback, useReducer, useState } from "react";

import { applyFormat, type FormatAction, type TextEdit } from "./format";
import type { EditorSelection } from "./types";
import {
  initialWikilinkState,
  insertWikilink,
  wikilinkReducer,
  type NoteSuggestion,
} from "./wikilink";

/**
 * Editing state around the uncontrolled `Editor` field (#156): the
 * toolbar and `[[` autocomplete read the last text/selection seen from
 * the field, compute a `TextEdit`, and hand it back to the host, which
 * applies it to the native input. `document` resets the buffer when the
 * host reloads the note; `notes` feeds the autocomplete (the vault's
 * `note_list`).
 */
export interface EditorComposer {
  suggestions: NoteSuggestion[];
  activeIndex: number;
  onChange(text: string, selection: EditorSelection): void;
  onSelectionChange(selection: EditorSelection): void;
  format(action: FormatAction): void;
  accept(note?: NoteSuggestion): void;
  move(delta: number): void;
  dismiss(): void;
}

export function useEditorComposer({
  document,
  notes,
  onChangeText,
  onEdit,
}: {
  document: string;
  notes: string[];
  onChangeText?(text: string): void;
  onEdit(edit: TextEdit): void;
}): EditorComposer {
  const [buffer, setBuffer] = useState(document);
  const [selection, setSelection] = useState<EditorSelection>({ start: 0, end: 0 });
  const [prevDocument, setPrevDocument] = useState(document);
  const [prevNotes, setPrevNotes] = useState(notes);
  const [autocomplete, dispatch] = useReducer(wikilinkReducer, initialWikilinkState);

  if (prevDocument !== document) {
    setPrevDocument(document);
    setBuffer(document);
    setSelection({ start: 0, end: 0 });
    dispatch({ type: "text", text: document, caret: 0, notes });
  } else if (prevNotes !== notes) {
    setPrevNotes(notes);
    dispatch({
      type: "text",
      text: buffer,
      caret: selection.end,
      notes,
    });
  }

  const onChange = useCallback(
    (text: string, next: EditorSelection) => {
      setBuffer(text);
      setSelection(next);
      dispatch({ type: "text", text, caret: next.end, notes });
      onChangeText?.(text);
    },
    [notes, onChangeText],
  );

  const onSelectionChange = useCallback(
    (next: EditorSelection) => {
      setSelection(next);
      dispatch({ type: "text", text: buffer, caret: next.end, notes });
    },
    [buffer, notes],
  );

  const applyEdit = useCallback(
    (edit: TextEdit) => {
      setBuffer(edit.text);
      setSelection(edit.selection);
      dispatch({
        type: "text",
        text: edit.text,
        caret: edit.selection.end,
        notes,
      });
      onEdit(edit);
    },
    [notes, onEdit],
  );

  const format = useCallback(
    (action: FormatAction) => applyEdit(applyFormat(buffer, selection, action)),
    [applyEdit, buffer, selection],
  );

  const accept = useCallback(
    (note?: NoteSuggestion) => {
      const target = note ?? autocomplete.suggestions[autocomplete.activeIndex];
      if (!autocomplete.context || !target) return;
      applyEdit(insertWikilink(buffer, autocomplete.context, target.path));
    },
    [applyEdit, autocomplete, buffer],
  );

  const move = useCallback((delta: number) => dispatch({ type: "move", delta }), []);
  const dismiss = useCallback(() => dispatch({ type: "dismiss" }), []);

  return {
    suggestions: autocomplete.suggestions,
    activeIndex: autocomplete.activeIndex,
    onChange,
    onSelectionChange,
    format,
    accept,
    move,
    dismiss,
  };
}
