/**
 * Engine span plumbing for the native editor prototype (#130).
 *
 * `md_parse_spans` (core/vault-ffi dispatcher, over `md_syntax`) returns
 * `SyntaxSpan`s whose `start_utf16`/`end_utf16` are UTF-16 code-unit
 * offsets — exactly JS string indexes, so emoji and ZWJ sequences need
 * no conversion on this side. The wire shape below mirrors the Rust
 * `Serialize` impls (`SpanKind` is externally tagged).
 */
export type EngineSpanKind =
  | { Heading: { level: number } }
  | "Bold"
  | "Italic"
  | "InlineCode"
  | { FencedCode: { lang: string } }
  | "Blockquote"
  | { ListItem: { ordered: boolean } }
  | { Task: { checked: boolean } }
  | { Link: { dest: string } }
  | { Image: { dest: string } }
  | { Wikilink: { target: string } }
  | "Frontmatter";

export interface EngineSpan {
  kind: EngineSpanKind;
  start_utf8: number;
  end_utf8: number;
  start_utf16: number;
  end_utf16: number;
}

/** Stable one-line label for a span kind (debug UI + tests). */
export function spanKindLabel(kind: EngineSpanKind): string {
  if (typeof kind === "string") return kind;
  const [name, payload] = Object.entries(kind)[0] ?? ["?"];
  const detail = Object.values(payload as Record<string, unknown>)[0];
  return detail === undefined ? name : `${name}(${String(detail)})`;
}

export interface TextSegment {
  text: string;
  /** Labels of spans covering this segment; empty = plain text. */
  kinds: string[];
}

/**
 * Cut `text` into non-overlapping segments at span boundaries, in
 * document order, covering the whole string once. Spans are sorted by
 * start (longest first on ties) and a span that starts inside an
 * already-taken segment is dropped — the spike renderer takes one
 * style per segment, so nested spans (bold inside a heading) keep the
 * outer style. Out-of-range offsets clamp into the string.
 */
export function segmentText(text: string, spans: readonly EngineSpan[]): TextSegment[] {
  if (text.length === 0) return [];
  const usable = spans
    .filter((span) => span.end_utf16 > span.start_utf16)
    .map((span) => ({
      start: Math.max(0, Math.min(span.start_utf16, text.length)),
      end: Math.max(0, Math.min(span.end_utf16, text.length)),
      label: spanKindLabel(span.kind),
    }))
    .filter((span) => span.end > span.start)
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const segments: TextSegment[] = [];
  let cursor = 0;
  for (const span of usable) {
    if (span.start < cursor) continue;
    if (span.start > cursor) {
      segments.push({ text: text.slice(cursor, span.start), kinds: [] });
    }
    segments.push({ text: text.slice(span.start, span.end), kinds: [span.label] });
    cursor = span.end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), kinds: [] });
  }
  return segments;
}
