import { useMemo } from "react";
import { Text, type TextStyle } from "react-native";

import { segmentText, type EngineSpan } from "./spans";

/**
 * Native styled-text prototype (#130, option b2): engine spans from
 * `md_parse_spans` rendered as nested RN `<Text>` — Android applies
 * them as real spans inside one text layout. This proves the span
 * payload renders on the native path; it is a *preview*, not an
 * editable field (RN `TextInput` cannot hold per-range styles — an
 * editable styled field needs a custom native view, the known main
 * cost of the native direction, recorded in the ADR).
 */

const MAX_SEGMENTS = 4000;

function styleForLabel(label: string): TextStyle {
  if (label.startsWith("Heading")) {
    const level = Number(/\((\d+)\)/.exec(label)?.[1] ?? 1);
    return { fontWeight: "700", fontSize: level <= 1 ? 24 : level === 2 ? 20 : 17 };
  }
  switch (label) {
    case "Bold":
      return { fontWeight: "700" };
    case "Italic":
    case "Blockquote":
    case "Frontmatter":
      return { fontStyle: "italic" };
    case "InlineCode":
    case "FencedCode":
      return { fontFamily: "monospace" };
    default:
      if (label.startsWith("Link") || label.startsWith("Wikilink") || label.startsWith("Image")) {
        return { textDecorationLine: "underline" };
      }
      return {};
  }
}

export function StyledPreview({ text, spans }: { text: string; spans: readonly EngineSpan[] }) {
  const segments = useMemo(() => segmentText(text, spans), [text, spans]);
  const shown = segments.slice(0, MAX_SEGMENTS);
  return (
    <Text style={{ fontSize: 16, lineHeight: 24, paddingHorizontal: 16, paddingVertical: 12 }}>
      {shown.map((segment, index) => (
        <Text key={index} style={segment.kinds[0] ? styleForLabel(segment.kinds[0]) : undefined}>
          {segment.text}
        </Text>
      ))}
      {segments.length > MAX_SEGMENTS ? (
        <Text style={{ fontStyle: "italic" }}>
          … ({segments.length - MAX_SEGMENTS} more segments not rendered in the spike)
        </Text>
      ) : null}
    </Text>
  );
}
