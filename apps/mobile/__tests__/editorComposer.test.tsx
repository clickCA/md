import React, { useEffect } from "react";
import { TextInput } from "react-native";
import TestRenderer from "react-test-renderer";

import { Editor, type EditorHandle } from "../src/editor/Editor";
import { EditorToolbar } from "../src/editor/EditorToolbar";
import { useEditorComposer, type EditorComposer } from "../src/editor/useEditorComposer";
import {
  filterNoteSuggestions,
  initialWikilinkState,
  insertWikilink,
  wikilinkContextAt,
  wikilinkReducer,
  wikilinkTarget,
} from "../src/editor/wikilink";
import { WikilinkSuggestions } from "../src/editor/WikilinkSuggestions";
import { resolveNoteTarget } from "../src/reader/links";
import { ThemeProvider } from "../src/theme/ThemeProvider";

const NOTES = ["alpha.md", "alphabet.md", "folder/alpha2.md", "beta.md"];

function Harness({
  document,
  notes,
  onChangeText,
  onEdit,
  apiRef,
}: {
  document: string;
  notes: string[];
  onChangeText?: (text: string) => void;
  onEdit: (edit: { text: string; selection: { start: number; end: number } }) => void;
  apiRef: { current: EditorComposer | null };
}) {
  const composer = useEditorComposer({ document, notes, onChangeText, onEdit });
  useEffect(() => {
    apiRef.current = composer;
  });
  return null;
}

function mountComposer(document = "hello world") {
  const onEdit = jest.fn();
  const onChangeText = jest.fn();
  const apiRef: { current: EditorComposer | null } = { current: null };
  const api = new Proxy({} as EditorComposer, {
    get: (_target, prop) => (apiRef.current as unknown as Record<PropertyKey, unknown>)[prop],
  });
  const element = (doc: string) => (
    <Harness
      document={doc}
      notes={NOTES}
      onChangeText={onChangeText}
      onEdit={onEdit}
      apiRef={apiRef}
    />
  );
  let tree!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    tree = TestRenderer.create(element(document));
  });
  return { tree, api, onEdit, onChangeText, element };
}

function press(tree: TestRenderer.ReactTestRenderer, label: string): void {
  const target = tree.root
    .findAllByProps({ accessibilityLabel: label })
    .find((node) => typeof node.props.onPress === "function");
  if (!target) throw new Error(`no pressable labelled ${label}`);
  TestRenderer.act(() => target.props.onPress());
}

describe("applyFormat through the composer", () => {
  it("formats at the last known selection", () => {
    const { api, onEdit } = mountComposer();
    TestRenderer.act(() => api.onChange("hello world", { start: 0, end: 5 }));
    TestRenderer.act(() => api.format("bold"));
    expect(onEdit).toHaveBeenCalledWith({
      text: "**hello** world",
      selection: { start: 2, end: 7 },
    });
  });

  it("forwards typed text to the autosave host", () => {
    const { api, onChangeText } = mountComposer();
    TestRenderer.act(() => api.onChange("hello!", { start: 6, end: 6 }));
    expect(onChangeText).toHaveBeenCalledWith("hello!");
  });

  it("resets the buffer when the host reloads the document", () => {
    const { tree, api, onEdit, element } = mountComposer();
    TestRenderer.act(() => api.onChange("typed", { start: 5, end: 5 }));
    TestRenderer.act(() => tree.update(element("fresh")));
    TestRenderer.act(() => api.format("heading"));
    expect(onEdit).toHaveBeenLastCalledWith({ text: "# fresh", selection: { start: 2, end: 2 } });
  });
});

describe("wikilink autocomplete through the composer", () => {
  it("filters while typing and inserts the active note", () => {
    const { api, onEdit } = mountComposer();
    TestRenderer.act(() => api.onChange("see [[al", { start: 8, end: 8 }));
    expect(api.suggestions.map((note) => note.title)).toEqual(["alpha", "alpha2", "alphabet"]);
    TestRenderer.act(() => api.accept());
    expect(onEdit).toHaveBeenCalledWith({
      text: "see [[alpha]]",
      selection: { start: 13, end: 13 },
    });
  });

  it("inserts the full vault path when the suggestion is nested", () => {
    const { api, onEdit } = mountComposer();
    TestRenderer.act(() => api.onChange("[[al", { start: 4, end: 4 }));
    TestRenderer.act(() => api.move(1));
    TestRenderer.act(() => api.accept());
    expect(onEdit).toHaveBeenCalledWith({
      text: "[[folder/alpha2]]",
      selection: { start: 17, end: 17 },
    });
  });

  it("wraps the active index", () => {
    const { api } = mountComposer();
    TestRenderer.act(() => api.onChange("[[", { start: 2, end: 2 }));
    expect(api.suggestions.map((note) => note.title)).toEqual([
      "beta",
      "alpha",
      "alpha2",
      "alphabet",
    ]);
    TestRenderer.act(() => api.move(1));
    expect(api.activeIndex).toBe(1);
    TestRenderer.act(() => api.move(-2));
    expect(api.activeIndex).toBe(3);
  });

  it("dismisses on back and stays closed until the link context changes", () => {
    const { api, onEdit } = mountComposer();
    TestRenderer.act(() => api.onChange("[[al", { start: 4, end: 4 }));
    expect(api.suggestions.length).toBeGreaterThan(0);
    TestRenderer.act(() => api.dismiss());
    expect(api.suggestions).toEqual([]);
    TestRenderer.act(() => api.onChange("[[alp", { start: 5, end: 5 }));
    expect(api.suggestions).toEqual([]);
    TestRenderer.act(() => api.onChange("[[alp]] [[beta", { start: 14, end: 14 }));
    expect(api.suggestions.map((note) => note.title)).toEqual(["beta"]);
    TestRenderer.act(() => api.accept());
    expect(onEdit).toHaveBeenLastCalledWith({
      text: "[[alp]] [[beta]]",
      selection: { start: 16, end: 16 },
    });
  });

  it("does nothing when the caret is not inside a wikilink", () => {
    const { api, onEdit } = mountComposer();
    TestRenderer.act(() => api.onChange("plain", { start: 5, end: 5 }));
    expect(api.suggestions).toEqual([]);
    TestRenderer.act(() => api.accept());
    expect(onEdit).not.toHaveBeenCalled();
  });
});

describe("wikilink helpers", () => {
  it("finds the open wikilink run at the caret", () => {
    expect(wikilinkContextAt("[[al", 4)).toEqual({ start: 0, end: 4, query: "al" });
    expect(wikilinkContextAt("x [[al]]", 6)).toEqual({ start: 2, end: 6, query: "al" });
    expect(wikilinkContextAt("x [[al]]", 7)).toBeNull();
    expect(wikilinkContextAt("[[a\nb", 5)).toBeNull();
    expect(wikilinkContextAt("[[alpha|ali", 11)).toEqual({
      start: 0,
      end: 11,
      query: "alpha",
    });
    expect(wikilinkContextAt("plain", 3)).toBeNull();
  });

  it("ranks title matches before path matches and honours the limit", () => {
    const notes = ["zeta/alpha.md", "alpha.md", "alphabet.md", "beta.md", "zeta/beta2.md"];
    expect(filterNoteSuggestions(notes, "alpha").map((note) => note.path)).toEqual([
      "alpha.md",
      "zeta/alpha.md",
      "alphabet.md",
    ]);
    expect(filterNoteSuggestions(notes, "zeta/").map((note) => note.path)).toEqual([
      "zeta/alpha.md",
      "zeta/beta2.md",
    ]);
    expect(filterNoteSuggestions(notes, "", 2)).toHaveLength(2);
    expect(filterNoteSuggestions(notes, "nope")).toEqual([]);
  });

  it("inserts a link and reuses an existing closing bracket pair", () => {
    expect(insertWikilink("[[al", wikilinkContextAt("[[al", 4)!, "folder/alpha.md")).toEqual({
      text: "[[folder/alpha]]",
      selection: { start: 16, end: 16 },
    });
    expect(insertWikilink("[[al]]", wikilinkContextAt("[[al]]", 4)!, "alpha.md")).toEqual({
      text: "[[alpha]]",
      selection: { start: 9, end: 9 },
    });
  });

  it("writes targets the reader's resolver maps back to the note", () => {
    const notes = ["alpha.md", "folder/alpha2.md", "deep/nested/note.md"];
    for (const path of notes) {
      expect(resolveNoteTarget(wikilinkTarget(path), null, notes)).toBe(path);
    }
  });

  it("keeps dismissal scoped to the link it was dismissed in", () => {
    const notes = ["a.md", "b.md"];
    let state = wikilinkReducer(initialWikilinkState, {
      type: "text",
      text: "[[a",
      caret: 3,
      notes,
    });
    expect(state.suggestions.map((note) => note.title)).toEqual(["a"]);
    state = wikilinkReducer(state, { type: "dismiss" });
    expect(state.suggestions).toEqual([]);
    state = wikilinkReducer(state, { type: "text", text: "[[ab", caret: 4, notes });
    expect(state.suggestions).toEqual([]);
    state = wikilinkReducer(state, { type: "text", text: "[[ab]] [[", caret: 9, notes });
    expect(state.suggestions.map((note) => note.title)).toEqual(["a", "b"]);
  });
});

describe("editor controls", () => {
  it("applies a toolbar edit to the native input and reports it", () => {
    const onChange = jest.fn();
    const editorRef = React.createRef<EditorHandle>();
    const proto = (
      TextInput as unknown as {
        prototype: { setNativeProps(props: object): void; focus(): void };
      }
    ).prototype;
    const setNativeProps = jest.spyOn(proto, "setNativeProps").mockImplementation(() => undefined);
    const focus = jest.spyOn(proto, "focus").mockImplementation(() => undefined);
    TestRenderer.act(() => {
      TestRenderer.create(
        <ThemeProvider schemeOverride="light">
          <Editor value="abc" onChange={onChange} onSave={jest.fn()} editorRef={editorRef} />
        </ThemeProvider>,
      );
    });
    TestRenderer.act(() =>
      editorRef.current?.applyEdit({ text: "xabc", selection: { start: 1, end: 1 } }),
    );
    expect(setNativeProps).toHaveBeenCalledWith({
      text: "xabc",
      selection: { start: 1, end: 1 },
    });
    expect(focus).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledWith("xabc", { start: 1, end: 1 });
  });

  it("runs the format action of every toolbar button", () => {
    const onAction = jest.fn();
    let tree!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        <ThemeProvider schemeOverride="light">
          <EditorToolbar onAction={onAction} />
        </ThemeProvider>,
      );
    });
    press(tree, "Bold");
    press(tree, "Link");
    expect(onAction.mock.calls).toEqual([["bold"], ["link"]]);
  });

  it("selects a suggestion row and hides when there are none", () => {
    const onSelect = jest.fn();
    const suggestion = { path: "b.md", title: "B" };
    let tree!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        <ThemeProvider schemeOverride="light">
          <WikilinkSuggestions
            suggestions={[{ path: "a.md", title: "A" }, suggestion]}
            activeIndex={1}
            onSelect={onSelect}
          />
        </ThemeProvider>,
      );
    });
    press(tree, "Insert B");
    expect(onSelect).toHaveBeenCalledWith(suggestion);

    let empty!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => {
      empty = TestRenderer.create(
        <ThemeProvider schemeOverride="light">
          <WikilinkSuggestions suggestions={[]} activeIndex={0} onSelect={onSelect} />
        </ThemeProvider>,
      );
    });
    expect(empty.root.findAllByProps({ accessibilityLabel: "Insert A" })).toHaveLength(0);
  });
});
