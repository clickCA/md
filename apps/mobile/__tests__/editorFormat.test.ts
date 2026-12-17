import { applyFormat } from "../src/editor/format";

describe("applyFormat", () => {
  it("wraps a non-empty selection and keeps the text selected", () => {
    expect(applyFormat("hello", { start: 0, end: 5 }, "bold")).toEqual({
      text: "**hello**",
      selection: { start: 2, end: 7 },
    });
    expect(applyFormat("hello", { start: 0, end: 5 }, "italic")).toEqual({
      text: "*hello*",
      selection: { start: 1, end: 6 },
    });
    expect(applyFormat("hello", { start: 0, end: 5 }, "inlineCode")).toEqual({
      text: "`hello`",
      selection: { start: 1, end: 6 },
    });
  });

  it("inserts markers at an empty caret and puts the caret between them", () => {
    expect(applyFormat("hello", { start: 2, end: 2 }, "bold")).toEqual({
      text: "he****llo",
      selection: { start: 4, end: 4 },
    });
  });

  it("toggles the markers off when the selection is already wrapped", () => {
    expect(applyFormat("**hello**", { start: 2, end: 7 }, "bold")).toEqual({
      text: "hello",
      selection: { start: 0, end: 5 },
    });
    expect(applyFormat("**hi**", { start: 0, end: 6 }, "bold")).toEqual({
      text: "hi",
      selection: { start: 0, end: 2 },
    });
  });

  it("toggles the markers off when the caret sits inside empty markers", () => {
    expect(applyFormat("****", { start: 2, end: 2 }, "bold")).toEqual({
      text: "",
      selection: { start: 0, end: 0 },
    });
  });

  it("does not unwrap bold when italicising its content", () => {
    expect(applyFormat("**x**", { start: 2, end: 3 }, "italic")).toEqual({
      text: "***x***",
      selection: { start: 3, end: 4 },
    });
  });

  it("clamps reversed and out-of-bounds selections", () => {
    expect(applyFormat("abc", { start: 3, end: 1 }, "bold")).toEqual({
      text: "a**bc**",
      selection: { start: 3, end: 5 },
    });
    expect(applyFormat("abc", { start: 99, end: 99 }, "bold")).toEqual({
      text: "abc****",
      selection: { start: 5, end: 5 },
    });
  });

  it("cycles headings per line and keeps the caret after the prefix", () => {
    expect(applyFormat("hello", { start: 0, end: 0 }, "heading")).toEqual({
      text: "# hello",
      selection: { start: 2, end: 2 },
    });
    expect(applyFormat("# hello", { start: 3, end: 3 }, "heading")).toEqual({
      text: "## hello",
      selection: { start: 4, end: 4 },
    });
    expect(applyFormat("###### hello", { start: 0, end: 0 }, "heading")).toEqual({
      text: "hello",
      selection: { start: 0, end: 0 },
    });
    expect(applyFormat("a\nb", { start: 0, end: 3 }, "heading")).toEqual({
      text: "# a\n# b",
      selection: { start: 2, end: 7 },
    });
  });

  it("keeps indentation when adding a heading", () => {
    expect(applyFormat("  hello", { start: 4, end: 4 }, "heading")).toEqual({
      text: "  # hello",
      selection: { start: 6, end: 6 },
    });
  });

  it("toggles bullet lists on every selected line", () => {
    expect(applyFormat("a\nb", { start: 0, end: 3 }, "bulletList")).toEqual({
      text: "- a\n- b",
      selection: { start: 2, end: 7 },
    });
    expect(applyFormat("- a\n- b", { start: 0, end: 7 }, "bulletList")).toEqual({
      text: "a\nb",
      selection: { start: 0, end: 3 },
    });
    expect(applyFormat("- a\nb", { start: 0, end: 5 }, "bulletList")).toEqual({
      text: "- a\n- b",
      selection: { start: 2, end: 7 },
    });
  });

  it("converts between bullets and tasks", () => {
    expect(applyFormat("- a", { start: 0, end: 3 }, "task")).toEqual({
      text: "- [ ] a",
      selection: { start: 6, end: 7 },
    });
    expect(applyFormat("- [ ] a", { start: 0, end: 7 }, "task")).toEqual({
      text: "a",
      selection: { start: 0, end: 1 },
    });
    expect(applyFormat("a", { start: 1, end: 1 }, "task")).toEqual({
      text: "- [ ] a",
      selection: { start: 7, end: 7 },
    });
  });

  it("inserts links around the selection and selects the url placeholder", () => {
    expect(applyFormat("hello", { start: 0, end: 5 }, "link")).toEqual({
      text: "[hello](url)",
      selection: { start: 8, end: 11 },
    });
    expect(applyFormat("hello", { start: 2, end: 2 }, "link")).toEqual({
      text: "he[](url)llo",
      selection: { start: 3, end: 3 },
    });
  });

  it("only touches whole lines inside the selection", () => {
    expect(applyFormat("a\nb\nc", { start: 2, end: 3 }, "bulletList")).toEqual({
      text: "a\n- b\nc",
      selection: { start: 4, end: 5 },
    });
  });
});
