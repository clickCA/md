import { useRef } from "react";
import { TextInput } from "react-native";

import type { EditorProps } from "./types";

/**
 * Native editor prototype (#130, option b1): a multiline RN
 * `TextInput` — a real platform text view on Android (IME ottocorrect,
 * handles and selection come from the OS). It cannot hold per-range
 * styles: RN exposes one style for the whole field, which is exactly
 * the trade-off the spike measures. Styled rendering is prototyped
 * separately in `StyledPreview` (engine spans), not inside the field.
 */
export function NativeEditor({
  value,
  onChange,
  onSelectionChange,
  autoCorrect,
  accessibilityLabel,
}: EditorProps) {
  // TextInput reports selection only via onSelectionChange, which can
  // lag the text event by one keystroke; keep the last known range.
  const lastSelection = useRef({ start: 0, end: 0 });
  return (
    <TextInput
      accessibilityLabel={accessibilityLabel ?? "Native editor (TextInput)"}
      value={value}
      onChangeText={(text) => {
        // Selection lags one event behind on Android; the screen also
        // reads onSelectionChange, so this reports the last known range.
        onChange(text, lastSelection.current);
      }}
      onSelectionChange={(event) => {
        const { selection } = event.nativeEvent;
        lastSelection.current = { start: selection.start, end: selection.end };
        onSelectionChange?.({ start: selection.start, end: selection.end });
      }}
      autoCorrect={autoCorrect}
      multiline
      textAlignVertical="top"
      placeholder="Type…"
      style={{ flex: 1, fontSize: 16, lineHeight: 24, paddingHorizontal: 16, paddingVertical: 12 }}
    />
  );
}
