import { benchNote, generateLargeNote, LARGE_NOTE_LINES, SMALL_NOTE } from "../src/editor/bench";
import { buildCodeMirrorHtml } from "../src/editor/codeMirrorHtml";
import { formatSummary, overBudgetCount, summarize } from "../src/editor/measure";
import { parseSpansJson, segmentFlags, spansToSegments } from "../src/editor/spans";

describe("bench notes (same input for both prototypes)", () => {
  it("small note is roughly 2 KB", () => {
    expect(SMALL_NOTE.length).toBeGreaterThan(1500);
    expect(SMALL_NOTE.length).toBeLessThan(3000);
    expect(SMALL_NOTE).toContain("# Editor feel bench");
    expect(benchNote("small")).toBe(SMALL_NOTE);
  });

  it("large note has exactly 10,000 lines and is deterministic", () => {
    const note = generateLargeNote();
    expect(note.split("\n")).toHaveLength(LARGE_NOTE_LINES + 1); // trailing newline
    expect(note.startsWith("# Bench note (10k lines)")).toBe(true);
    expect(note).toContain("## Section at line 10000");
    expect(generateLargeNote()).toBe(note);
    expect(generateLargeNote(3).split("\n")).toHaveLength(4);
  });
});

describe("measurement summaries", () => {
  it("summarises count/avg/max/last and handles no samples", () => {
    expect(summarize([])).toEqual({ count: 0, avgMs: 0, maxMs: 0, lastMs: 0 });
    expect(summarize([10, 20, 30])).toEqual({ count: 3, avgMs: 20, maxMs: 30, lastMs: 30 });
    expect(formatSummary("keystroke", [])).toContain("no samples");
    expect(formatSummary("keystroke", [16.7])).toContain("avg=16.7ms");
  });

  it("counts samples over one 60fps frame", () => {
    expect(overBudgetCount([8, 16.7, 17, 100])).toBe(2);
    expect(overBudgetCount([8, 16.7, 17, 100], 50)).toBe(1);
  });
});

describe("md_parse_spans segmentation", () => {
  const text = "# Hi\n\nA **bold** [link](https://x.test) day.\n";

  it("parses bridge JSON and rejects malformed payloads", () => {
    const spans = parseSpansJson(
      '[{"kind":"heading","startUtf16":0,"endUtf16":4,"level":1},' +
        '{"kind":"bold","startUtf16":9,"endUtf16":15}]',
    );
    expect(spans).toHaveLength(2);
    expect(spans[0]).toEqual({ kind: "heading", startUtf16: 0, endUtf16: 4, level: 1 });
    expect(() => parseSpansJson("{}")).toThrow();
    expect(() => parseSpansJson('[{"kind":"bold"}]')).toThrow();
    expect(() => parseSpansJson("not json")).toThrow();
  });

  it("splits text at span boundaries and reassembles exactly", () => {
    const spans = parseSpansJson(
      '[{"kind":"heading","startUtf16":0,"endUtf16":4,"level":1},' +
        '{"kind":"bold","startUtf16":10,"endUtf16":14},' +
        '{"kind":"link","startUtf16":18,"endUtf16":22,"dest":"https://x.test"}]',
    );
    const segments = spansToSegments(text, spans);
    expect(segments.map((s) => s.text).join("")).toBe(text);
    const bold = segments.find((s) => s.text === "bold");
    expect(bold?.kinds).toEqual(["bold"]);
    expect(segmentFlags(bold?.kinds ?? [])).toMatchObject({ bold: true, link: false });
    const link = segments.find((s) => s.text === "link");
    expect(segmentFlags(link?.kinds ?? [])).toMatchObject({ link: true });
  });

  it("clamps out-of-range spans and accumulates overlaps", () => {
    const segments = spansToSegments("abcdef", [
      { kind: "bold", startUtf16: -5, endUtf16: 99 },
      { kind: "italic", startUtf16: 2, endUtf16: 4 },
    ]);
    expect(segments.map((s) => s.text).join("")).toBe("abcdef");
    expect(segments.find((s) => s.text === "cd")?.kinds).toEqual(["bold", "italic"]);
    expect(spansToSegments("", [{ kind: "bold", startUtf16: 0, endUtf16: 1 }])).toEqual([]);
  });
});

describe("CodeMirror WebView page", () => {
  it("pins the CodeMirror CDN bundles and bakes the document in", () => {
    const html = buildCodeMirrorHtml("# Hello\n</script><script>alert(1)</script>", false);
    expect(html).toContain("@codemirror/view@6.43.15/+esm");
    expect(html).toContain("@codemirror/lang-markdown@6.5.2/+esm");
    expect(html).toContain('type: "ready"');
    expect(html).toContain('type: "change"');
    // The user's `</script>` must not terminate the inline script.
    expect(html).not.toContain("</script><script>alert(1)");
    expect(html).toContain("\\u003c/script>");
  });

  it("switches page colours for dark mode", () => {
    expect(buildCodeMirrorHtml("x", true)).toContain("#1c1917");
    expect(buildCodeMirrorHtml("x", false)).toContain("#ffffff");
  });
});
