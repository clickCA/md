import { generateLargeNote, noteStats, SMALL_NOTE } from "../src/editor/bench";
import { segmentText, spanKindLabel, type EngineSpan } from "../src/editor/spans";

/* Spike bench documents + span segmentation (#130): the 10k-line
 * stress note and the UTF-16 segmenter both prototypes share. */

describe("bench documents", () => {
  it("small note is roughly 2 KB with every span kind represented", () => {
    const stats = noteStats(SMALL_NOTE);
    expect(stats.utf8Bytes).toBeGreaterThan(1200);
    expect(stats.utf8Bytes).toBeLessThan(3200);
    expect(stats.lines).toBeGreaterThan(20);
    for (const needle of [
      "# ",
      "**bold**",
      "*italic*",
      "`inline code`",
      "- [ ]",
      "- [x]",
      "[[wikilink]]",
      "👩‍👩‍👧‍👦",
      "café",
    ]) {
      expect(SMALL_NOTE).toContain(needle);
    }
  });

  it("large note generates exactly 10,000 deterministic lines", () => {
    const text = generateLargeNote();
    expect(noteStats(text).lines).toBe(10_000);
    expect(text).toContain("# Section 1\n");
    expect(text).toContain("- [ ] task on line 25");
    expect(generateLargeNote(3)).toBe(generateLargeNote(3));
    expect(noteStats(generateLargeNote(3)).lines).toBe(3);
  });

  it("noteStats counts UTF-8 bytes across surrogate pairs", () => {
    // "é" = 2 bytes, "👋" = 4 bytes, "a" = 1 byte; chars are UTF-16 units.
    expect(noteStats("éa👋")).toEqual({ chars: 4, lines: 0, utf8Bytes: 7 });
  });
});

describe("span segmentation", () => {
  const span = (kind: EngineSpan["kind"], start_utf16: number, end_utf16: number): EngineSpan => ({
    kind,
    start_utf8: start_utf16,
    end_utf8: end_utf16,
    start_utf16,
    end_utf16,
  });

  it("labels every engine span kind", () => {
    expect(spanKindLabel("Bold")).toBe("Bold");
    expect(spanKindLabel({ Heading: { level: 2 } })).toBe("Heading(2)");
    expect(spanKindLabel({ Task: { checked: true } })).toBe("Task(true)");
    expect(spanKindLabel({ Wikilink: { target: "x" } })).toBe("Wikilink(x)");
  });

  it("segments plain/styled/plain around a bold span, covering all text", () => {
    const text = "a **b** c";
    const segments = segmentText(text, [span("Bold", 2, 7)]);
    expect(segments).toEqual([
      { text: "a ", kinds: [] },
      { text: "**b**", kinds: ["Bold"] },
      { text: " c", kinds: [] },
    ]);
    expect(segments.map((s) => s.text).join("")).toBe(text);
  });

  it("honours UTF-16 offsets after a surrogate-pair emoji", () => {
    const text = "👩‍👩‍👧‍👦!";
    // Family emoji = 11 UTF-16 units (ZWJ sequence); "!" at index 11.
    expect(text.length).toBe(12);
    const segments = segmentText(text, [span("Bold", 11, 12)]);
    expect(segments).toEqual([
      { text: "👩‍👩‍👧‍👦", kinds: [] },
      { text: "!", kinds: ["Bold"] },
    ]);
  });

  it("drops overlapping nested spans and clamps out-of-range offsets", () => {
    const text = "abcdef";
    const segments = segmentText(text, [
      span({ Heading: { level: 1 } }, 0, 6),
      span("Bold", 2, 4),
      span("Italic", -5, 99),
    ]);
    expect(segments).toEqual([{ text: "abcdef", kinds: ["Heading(1)"] }]);
    expect(segmentText("", [span("Bold", 0, 1)])).toEqual([]);
  });
});
