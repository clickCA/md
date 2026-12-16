import { ScrollView, Text } from "react-native";

import { segmentFlags, spansToSegments, type SyntaxSpanJson } from "./spans";

/**
 * Stage-2 probe for the native path (#130): the *read* side of an
 * Expo-View-styled editor — `md_parse_spans` spans (via the
 * vault-ffi module) rendered as styled RN `<Text>` runs next to
 * the plain TextInput. It proves spans cross the bridge cheaply
 * and map onto UTF-16 offsets without conversion; it does not
 * prove styled *editing* (that needs a custom native view owning
 * selection + spans, costed in the ADR).
 */
export function StyledPreview({ text, spans }: { text: string; spans: SyntaxSpanJson[] | null }) {
  if (spans === null) {
    return (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12 }}>
        <Text className="text-muted-foreground">styled preview: waiting for spans…</Text>
      </ScrollView>
    );
  }
  const segments = spansToSegments(text, spans);
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12 }}>
      <Text selectable={false} style={{ fontSize: 16, lineHeight: 23 }}>
        {segments.map((segment, index) => {
          const flags = segmentFlags(segment.kinds);
          return (
            <Text
              key={index}
              style={{
                fontWeight: flags.bold ? "bold" : "normal",
                fontStyle: flags.italic ? "italic" : "normal",
                fontFamily: flags.monospace ? "monospace" : undefined,
                textDecorationLine: flags.link ? "underline" : "none",
                fontSize: flags.heading ? 20 : undefined,
              }}
            >
              {segment.text}
            </Text>
          );
        })}
      </Text>
    </ScrollView>
  );
}
