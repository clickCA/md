/**
 * Deterministic bench notes for the editor-feel spike (#130): the
 * same documents load into both prototypes (native TextInput and
 * isolated WebView CodeMirror) so their measurements compare like
 * for like. Pure and dependency-free so the Jest tests pin the
 * sizes the ADR quotes.
 */

/** Line count of the large bench note (the issue's testing plan). */
export const LARGE_NOTE_LINES = 10_000;

/**
 * The small bench note: ~2 KB of mixed Markdown (headings, bold,
 * links, a task list, a fenced block) so styling/span costs are
 * visible on a realistic note, not just plain prose.
 */
export const SMALL_NOTE: string = [
  "# Editor feel bench",
  "",
  "A **small** realistic note with [a link](https://example.com), `inline code`,",
  "and a [[wikilink]] so both prototypes exercise the same styling surface.",
  "",
  "## Checklist",
  "",
  "- [x] mount both editors from this text",
  "- [ ] type, select, scroll, resize the keyboard",
  "",
  "> A blockquote line to exercise span styling.",
  "",
  "```ts",
  "const note = loadBenchNote();",
  "```",
  "",
  "Second paragraph with enough prose to wrap a few lines on a phone",
  "width and to give the selection handles something to grab. Typing",
  "latency, autocorrect suggestions, emoji composition and cursor",
  "handle dragging are all measured against this text first.",
  "",
  "Trailing line so the note ends with a newline boundary to edit at.",
  "",
  "## More prose",
  "",
  "A second realistic section, because a 2 KB note is the size a",
  "journal entry or a meeting note reaches by the time it stops",
  "being a scratchpad. Both prototypes load this byte-for-byte,",
  "then the measurements diverge: how quickly the first frame with",
  "the text lands, how the editor keeps up when Gboard composes a",
  "word and commits it, whether selection handles track the finger",
  "on the first grab, and whether scrolling to the end of a long",
  "document stays glued to the input events or drifts behind.",
  "",
  "- bullet one with a **bold** phrase inside it",
  "- bullet two with `code` and a [link](https://example.com/path)",
  "- bullet three with a [[wikilink]] to another note entirely",
  "",
  "Final paragraph. Editing at the end of the document is where",
  "scroll-following bugs and keyboard-resize jumps show up first,",
  "so both spikes end their small-note script here, at the tail.",
  "",
].join("\n");

/**
 * The large bench note: `lines` numbered lines with a heading every
 * thousand lines. Deterministic (no randomness, no clock) so both
 * prototypes — and repeat runs — see byte-identical input.
 */
export function generateLargeNote(lines: number = LARGE_NOTE_LINES): string {
  const parts: string[] = [];
  for (let i = 1; i <= lines; i++) {
    if (i === 1) {
      parts.push("# Bench note (10k lines)");
    } else if (i % 1000 === 0) {
      parts.push(`## Section at line ${i}`);
    } else {
      parts.push(`Line ${i}: bench prose for the editor-feel spike, with **bold** ${i}.`);
    }
  }
  return parts.join("\n") + "\n";
}

export type BenchNoteId = "small" | "large";

export function benchNote(id: BenchNoteId): string {
  return id === "large" ? generateLargeNote() : SMALL_NOTE;
}

export function benchNoteLabel(id: BenchNoteId): string {
  return id === "large" ? "10k-line note" : "small note (~2 KB)";
}
