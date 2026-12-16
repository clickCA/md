/**
 * `md_parse_spans` results as they cross the vault-ffi bridge,
 * plus the pure segmentation that turns them into styled RN
 * `<Text>` runs for the native prototype's styled preview (#130).
 *
 * The Kotlin glue (`VaultFfiGlue.mdParseSpansJson`) emits a JSON
 * array string — `[{kind, startUtf16, endUtf16, …}]` — because the
 * Expo module surface speaks JSON strings like `invoke` does.
 * Offsets are UTF-16 code units (see Editor.types.ts), clamped
 * here so a stale span arriving after an edit can never slice
 * outside the current text.
 */

export interface SyntaxSpanJson {
  kind: string;
  startUtf16: number;
  endUtf16: number;
  /** Heading: 1–6. */
  level?: number;
  /** FencedCode: info-string language, may be "". */
  lang?: string;
  /** Task: checkbox state. */
  checked?: boolean;
  /** ListItem: ordered-list marker. */
  ordered?: boolean;
  /** Link/Image: destination. */
  dest?: string;
  /** Wikilink: target title. */
  target?: string;
}

/** Parse + validate the bridge JSON; throws on malformed payloads. */
export function parseSpansJson(json: string): SyntaxSpanJson[] {
  const raw: unknown = JSON.parse(json);
  if (!Array.isArray(raw)) throw new Error("md_parse_spans: payload is not an array");
  return raw.map((entry, index) => {
    if (typeof entry !== "object" || entry === null) {
      throw new Error(`md_parse_spans: entry ${index} is not an object`);
    }
    const e = entry as Record<string, unknown>;
    const kind = e.kind;
    const start = e.startUtf16;
    const end = e.endUtf16;
    if (typeof kind !== "string" || typeof start !== "number" || typeof end !== "number") {
      throw new Error(`md_parse_spans: entry ${index} missing kind/startUtf16/endUtf16`);
    }
    const span: SyntaxSpanJson = { kind, startUtf16: start, endUtf16: end };
    if (typeof e.level === "number") span.level = e.level;
    if (typeof e.lang === "string") span.lang = e.lang;
    if (typeof e.checked === "boolean") span.checked = e.checked;
    if (typeof e.ordered === "boolean") span.ordered = e.ordered;
    if (typeof e.dest === "string") span.dest = e.dest;
    if (typeof e.target === "string") span.target = e.target;
    return span;
  });
}

export interface TextSegment {
  text: string;
  /** Span kinds covering this run, outermost last. Empty = plain. */
  kinds: string[];
}

/**
 * Split `text` at every span boundary into styled runs. Spans are
 * clamped to the text, empty/inverted ranges dropped, overlapping
 * spans (bold inside a link) accumulate kinds on the shared run.
 * Runs concatenate back to the exact input text.
 */
export function spansToSegments(text: string, spans: readonly SyntaxSpanJson[]): TextSegment[] {
  if (text.length === 0) return [];
  const clamped = spans
    .map((span) => ({
      kind: span.kind,
      start: Math.max(0, Math.min(span.startUtf16, text.length)),
      end: Math.max(0, Math.min(span.endUtf16, text.length)),
    }))
    .filter((span) => span.end > span.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const boundaries = new Set<number>([0, text.length]);
  for (const span of clamped) {
    boundaries.add(span.start);
    boundaries.add(span.end);
  }
  const points = [...boundaries].sort((a, b) => a - b);

  const segments: TextSegment[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i]!;
    const end = points[i + 1]!;
    if (end <= start) continue;
    const kinds = clamped
      .filter((span) => span.start <= start && span.end >= end)
      .map((s) => s.kind);
    segments.push({ text: text.slice(start, end), kinds });
  }
  return segments;
}

/** Style keys a segment's kinds imply, for the preview renderer. */
export function segmentFlags(kinds: readonly string[]): {
  bold: boolean;
  italic: boolean;
  monospace: boolean;
  link: boolean;
  heading: boolean;
} {
  return {
    bold: kinds.includes("bold") || kinds.includes("heading"),
    italic: kinds.includes("italic") || kinds.includes("blockquote"),
    monospace: kinds.includes("inlineCode") || kinds.includes("fencedCode"),
    link: kinds.includes("link") || kinds.includes("wikilink") || kinds.includes("image"),
    heading: kinds.includes("heading"),
  };
}
