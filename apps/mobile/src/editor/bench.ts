/**
 * Deterministic spike documents (#130): the same notes load into both
 * editor prototypes. The small note exercises every span kind the
 * engine emits (headings, bold/italic, code, tasks, links, emoji);
 * the large one is the 10k-line scroll/typing stress case from the
 * issue's testing plan. Pure data — no RN imports — so the Jest suite
 * covers it like the shell spike's bench rows.
 */

export const SMALL_NOTE = `# Editor feel — small note

A **bold** claim, an *italic* aside, and \`inline code\` with a
[Markdown link](https://example.com) plus a [[wikilink]].

> Blockquotes should feel calm while typing.

- [ ] unchecked task
- [x] checked task with **nested bold**
1. ordered item one
2. ordered item two

\`\`\`ts
const feel = "keystroke to glyph";
\`\`\`

Emoji check: 👋🏽, 👩‍👩‍👧‍👦 (ZWJ sequence), flags 🇹🇭, and
accents — café, naïve, résumé — because UTF-16 offsets must survive
surrogate pairs and multi-byte characters.

## Notes on notes

This paragraph exists so the small sample lands near the issue's
2 KB mark: enough prose to scroll a little, enough markup that both
editors have real work to do, and a long line that wraps at phone
width — a deliberately tedious sentence that nobody should have to
type on a small soft keyboard ever, repeated here with commas,
semicolons; dashes - like this - and (parentheses).

- trailing list item before the end

## A little more prose

Typing feel is mostly invisible when it works: the glyph lands where
the finger already committed, the caret stays put under composition,
and undo on a soft keyboard is a small act of faith. A 2 KB note is
enough to notice scroll anchoring — where the viewport chooses to
remain while the keyboard takes the bottom third — and enough markup
that losing **bold** or the task checkboxes would be obvious in a
side-by-side comparison against the WebView build.

One more paragraph for ballast, because a spike note that is honest
about byte counts should simply say how large it is instead of
pretending: this sample targets roughly two kilobytes, and the
large sample targets ten thousand lines. Both load into both
editors unchanged, which is the entire point.

\`\`\`
plain fenced block, no language
second line stays plain
\`\`\`
`;

export const LARGE_LINE_COUNT = 10_000;

/** Deterministic 10k-line note (every 500th line is a heading). */
export function generateLargeNote(lineCount: number = LARGE_LINE_COUNT): string {
  const lines: string[] = [];
  for (let i = 1; i <= lineCount; i++) {
    if (i % 500 === 1) {
      lines.push(`# Section ${i}`);
    } else if (i % 25 === 0) {
      lines.push(`- [ ] task on line ${i} with a [[wikilink-${i}]]`);
    } else {
      lines.push(`Line ${i}: ordinary prose with **bold** and \`code\` inside it.`);
    }
  }
  return lines.join("\n") + "\n";
}

export interface NoteStats {
  /** UTF-16 code units (JS `.length`). */
  chars: number;
  /** Newline count (a trailing newline counts its line). */
  lines: number;
  /** UTF-8 encoded byte length. */
  utf8Bytes: number;
}

export function noteStats(text: string): NoteStats {
  let utf8Bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    utf8Bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return { chars: text.length, lines: text.split("\n").length - 1, utf8Bytes };
}
