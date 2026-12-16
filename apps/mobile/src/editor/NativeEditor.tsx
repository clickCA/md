import { useRef } from "react";
import { TextInput } from "react-native";

import type { EditorProps, EditorSelection } from "./Editor.types";

/**
 * Native prototype (b), stage 1: a plain multiline RN `TextInput` —
 * a real Android `EditText` under the hood, so Gboard suggestions,
 * autocorrect, emoji composition, cursor handles and the system
 * selection toolbar are the platform's own. No styling: spans come
 * from the styled preview next to it (`StyledPreview`, fed by
 * `md_parse_spans` through vault-ffi), which is the stage-2 probe.
 */
export interface NativeEditorProps extends EditorProps {
  /** Spike instrumentation: first layout (time-to-open signal). */
  onFirstLayoutSpike?(): void;
}

export function NativeEditor(props: NativeEditorProps) {
  const selectionRef = useRef<EditorSelection>({ start: 0, end: 0 });
  const laidOutRef = useRef(false);

  return (
    <TextInput
      accessibilityLabel="Native editor (TextInput prototype)"
      autoCapitalize="sentences"
      // Autocorrect/spellcheck stay ON: the issue names IME feel as
      // the thing being measured, and a markdown editor that turns
      // them off hides Gboard's suggestion strip entirely.
      autoCorrect
      autoFocus={props.autoFocus ?? false}
      blurOnSubmit={false}
      multiline
      onChangeText={(text) => props.onChange(text, selectionRef.current)}
      onLayout={() => {
        if (laidOutRef.current) return;
        laidOutRef.current = true;
        props.onFirstLayoutSpike?.();
      }}
      // No onScroll on RN TextInput (0.88 types): native-editor
      // scrolling cannot be counted from JS — the spike observes
      // it via screenrecord/swipes instead (see ADR).
      onSelectionChange={(event) => {
        const { start, end } = event.nativeEvent.selection;
        selectionRef.current = { start, end };
        props.onSelectionChange?.({ start, end });
      }}
      placeholder="Type here…"
      scrollEnabled
      selection={props.selection}
      spellCheck
      style={{
        flex: 1,
        fontSize: 16,
        lineHeight: 23,
        padding: 12,
        textAlignVertical: "top",
      }}
      textAlignVertical="top"
      value={props.value}
    />
  );
}
