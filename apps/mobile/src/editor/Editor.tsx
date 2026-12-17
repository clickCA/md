import { useImperativeHandle, useRef, type ComponentRef, type Ref } from "react";
import { TextInput } from "react-native";

import { useTheme } from "../theme/ThemeProvider";
import type { TextEdit } from "./format";
import type { EditorProps } from "./types";

/** Imperative seam for host toolbar/autocomplete edits (#156): the field
 * stays uncontrolled, so hosts push a computed replacement into it. */
export interface EditorHandle {
  applyEdit(edit: TextEdit): void;
}

/**
 * Editor v1 (#155) behind the `EditorProps` interface: the native
 * `TextInput` backend the #130 spike chose (see the ADR *editor feel*
 * decision). The field is deliberately **uncontrolled** (`defaultValue`
 * + a local buffer) as the ADR's build observation requires: RN sends the
 * full document per keystroke anyway, and a controlled field would round
 * every keystroke through React state on a 10k-line note. The host reads
 * the buffer through `onChange` and remounts (new `key`) when it must
 * replace the document, e.g. after reloading a stale note.
 */
export function Editor({
  value,
  onChange,
  onSave,
  selection,
  onSelectionChange,
  autoCorrect,
  accessibilityLabel,
  monospace,
  editorRef,
}: EditorProps & { monospace?: boolean; editorRef?: Ref<EditorHandle> }) {
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  // TextInput reports selection only via onSelectionChange, which can
  // lag the text event by one keystroke; keep the last known range.
  const lastSelection = useRef(selection ?? { start: 0, end: 0 });
  // The interface's `base` is "the snapshot at load"; the host owns the
  // real disk base and ignores this argument (see useNoteEditor).
  const baseAtMount = useRef(value);
  const { theme } = useTheme();

  useImperativeHandle(
    editorRef,
    () => ({
      applyEdit({ text, selection: next }) {
        inputRef.current?.setNativeProps({ text, selection: next });
        inputRef.current?.focus();
        lastSelection.current = next;
        onChange(text, next);
      },
    }),
    [onChange],
  );

  return (
    <TextInput
      ref={inputRef}
      accessibilityLabel={accessibilityLabel ?? "Note editor"}
      defaultValue={value}
      onChangeText={(text) => onChange(text, lastSelection.current)}
      onSelectionChange={(event) => {
        const { selection: next } = event.nativeEvent;
        lastSelection.current = { start: next.start, end: next.end };
        onSelectionChange?.(lastSelection.current);
      }}
      onBlur={() => onSave(baseAtMount.current)}
      autoCorrect={autoCorrect}
      multiline
      scrollEnabled
      textAlignVertical="top"
      placeholder="Start writing…"
      placeholderTextColor={theme["muted-foreground"]}
      style={{
        flex: 1,
        fontSize: 16,
        lineHeight: 24,
        paddingHorizontal: 16,
        paddingVertical: 12,
        fontFamily: monospace ? "monospace" : undefined,
        color: theme.foreground,
        backgroundColor: theme.background,
      }}
    />
  );
}
