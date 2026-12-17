jest.mock("../modules/vault-ffi/src/VaultFfiModule", () => ({
  __esModule: true,
  default: {
    invoke: jest.fn(async () => "null"),
    sessionOpen: jest.fn(async (root: string) => root),
    sessionInvoke: jest.fn(async () => "null"),
    sessionClose: jest.fn(async () => undefined),
    defaultVaultDir: jest.fn(() => "/data/files/vaults/default"),
    sandboxDir: jest.fn(() => "/data/files"),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}));

const markdownCapture: { props: Record<string, unknown> | null } = { props: null };

jest.mock("@ronradtke/react-native-markdown-display", () => {
  const React = require("react") as typeof import("react");
  const { Text, View } = require("react-native") as typeof import("react-native");
  function Markdown(props: { children?: unknown }) {
    const capture = (globalThis as { __mdCapture?: { props: Record<string, unknown> | null } })
      .__mdCapture;
    if (capture) capture.props = props as Record<string, unknown>;
    return React.createElement(
      View,
      null,
      React.createElement(Text, null, String(props.children ?? "")),
    );
  }
  return { __esModule: true, default: Markdown };
});

(globalThis as { __mdCapture?: typeof markdownCapture }).__mdCapture = markdownCapture;

import React from "react";
import TestRenderer from "react-test-renderer";
import type { ReactTestRendererJSON } from "react-test-renderer";
import { Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { BrokenLink } from "@md/shared";

import { classifyHref, handleLinkPress, resolveNoteTarget } from "../src/reader/links";
import {
  chunkIndexForLine,
  chunkReaderContent,
  prepareReaderContent,
} from "../src/reader/markdownContent";
import { NoteReader } from "../src/reader/NoteReader";
import { useNoteReader, type NoteReaderDeps } from "../src/reader/useNoteReader";
import { ThemeProvider } from "../src/theme/ThemeProvider";

type JsonNode = ReactTestRendererJSON | ReactTestRendererJSON[] | string | null;

function collectStrings(node: JsonNode, acc: string[]): string[] {
  if (typeof node === "string") acc.push(node);
  else if (Array.isArray(node)) for (const child of node) collectStrings(child, acc);
  else if (node !== null) for (const child of node.children ?? []) collectStrings(child, acc);
  return acc;
}

function textOf(tree: TestRenderer.ReactTestRenderer): string {
  return collectStrings(tree.toJSON(), []).join(" ");
}

async function flush(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await TestRenderer.act(async () => {});
  }
}

async function press(tree: TestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const found = tree.root.findAllByProps({ accessibilityLabel: label });
  const target = found.find((n) => typeof n.props.onPress === "function");
  if (!target) throw new Error(`no pressable with label "${label}"`);
  await TestRenderer.act(async () => {
    target.props.onPress();
  });
  await flush(3);
}

const NOTES = ["index.md", "notes/docs.md", "areas/dev/Deep.md", "Other Note.md"];

describe("resolveNoteTarget / classifyHref", () => {
  it("resolves by title, path, alias and fragment", () => {
    expect(resolveNoteTarget("docs", "index.md", NOTES)).toBe("notes/docs.md");
    expect(resolveNoteTarget("notes/docs.md", "index.md", NOTES)).toBe("notes/docs.md");
    expect(resolveNoteTarget("Other Note|Alias", "index.md", NOTES)).toBe("Other Note.md");
    expect(resolveNoteTarget("docs#Section", "index.md", NOTES)).toBe("notes/docs.md");
    expect(resolveNoteTarget("Deep", "index.md", NOTES)).toBe("areas/dev/Deep.md");
  });

  it("resolves source-relative links including ..", () => {
    expect(resolveNoteTarget("../docs", "areas/dev/Deep.md", NOTES)).toBe("notes/docs.md");
    expect(resolveNoteTarget("../../notes/docs.md", "areas/dev/Deep.md", NOTES)).toBe(
      "notes/docs.md",
    );
    expect(resolveNoteTarget("./docs.md", "notes/docs.md", NOTES)).toBe("notes/docs.md");
  });

  it("returns null for ambiguous suffix/title and missing targets", () => {
    const dupes = ["a/same.md", "b/same.md", "index.md"];
    expect(resolveNoteTarget("same", "index.md", dupes)).toBeNull();
    expect(resolveNoteTarget("Missing", "index.md", NOTES)).toBeNull();
    expect(resolveNoteTarget("../escape", "index.md", NOTES)).toBeNull();
  });

  it("classifies external, anchor, image, wiki and markdown links", () => {
    expect(classifyHref("https://example.com/x", "index.md", NOTES)).toEqual({
      type: "external",
      url: "https://example.com/x",
    });
    expect(classifyHref("#heading", "index.md", NOTES)).toEqual({
      type: "anchor",
      href: "#heading",
    });
    expect(classifyHref("#wiki:Other%20Note", "index.md", NOTES)).toMatchObject({
      type: "note",
      path: "Other Note.md",
    });
    expect(classifyHref("#wiki:Nope", "index.md", NOTES)).toEqual({
      type: "unresolved",
      target: "Nope",
    });
    expect(classifyHref("notes/docs.md", "index.md", NOTES)).toMatchObject({
      type: "note",
      path: "notes/docs.md",
    });
    expect(classifyHref("assets/pic.png", "index.md", NOTES)).toEqual({
      type: "image",
      src: "assets/pic.png",
    });
    expect(classifyHref("", "index.md", NOTES)).toEqual({ type: "ignore" });
  });

  it("handleLinkPress dispatches to the right callback", () => {
    const ctx = {
      fromPath: "index.md",
      notes: NOTES,
      openNote: jest.fn(),
      openExternal: jest.fn(),
      openImage: jest.fn(),
      onUnresolved: jest.fn(),
    };
    handleLinkPress("#wiki:docs", ctx);
    expect(ctx.openNote).toHaveBeenCalledWith("notes/docs.md");
    handleLinkPress("mailto:a@b.c", ctx);
    expect(ctx.openExternal).toHaveBeenCalledWith("mailto:a@b.c");
    handleLinkPress("img/x.webp", ctx);
    expect(ctx.openImage).toHaveBeenCalledWith("img/x.webp");
    handleLinkPress("#wiki:Gone", ctx);
    expect(ctx.onUnresolved).toHaveBeenCalledWith("Gone");
    handleLinkPress("#local", ctx);
    expect(ctx.openNote).toHaveBeenCalledTimes(1);
  });
});

describe("prepareReaderContent", () => {
  it("rewrites wikilinks and image embeds, leaving code untouched", () => {
    const source = [
      "See [[docs|Docs]] and ![[assets/shot.png]] and [[Deep]]",
      "`[[code]]` stays",
      "```md",
      "[[fenced]] and - [ ] task",
      "```",
      "- [ ] todo",
      "- [x] done",
    ].join("\n");
    const out = prepareReaderContent(source);
    expect(out).toContain("[Docs](#wiki:docs%7CDocs)");
    expect(out).toContain("![](<assets/shot.png>)");
    expect(out).toContain("`[[code]]` stays");
    expect(out).toContain("[[fenced]] and - [ ] task");
    expect(out).toContain("- ☐ todo");
    expect(out).toContain("- ☑ done");
    expect(out).not.toContain("![[Deep]]");
  });
});

describe("chunkReaderContent", () => {
  it("splits a long note into bounded chunks preserving lines", () => {
    const lines = Array.from({ length: 5000 }, (_v, i) => `Line ${i} text.`);
    const content = lines.join("\n\n");
    const chunks = chunkReaderContent(content, 250);
    expect(chunks.length).toBeGreaterThan(10);
    for (const chunk of chunks) {
      expect(chunk.text.split("\n").length).toBeLessThanOrEqual(250);
    }
    expect(chunks.map((c) => c.text).join("\n")).toBe(content);
    expect(chunks[0].startLine).toBe(0);
    expect(chunkIndexForLine(chunks, 1)).toBe(0);
    expect(chunkIndexForLine(chunks, chunks[chunks.length - 1].endLine)).toBe(chunks.length - 1);
  });

  it("keeps a fenced block with blank lines in one chunk", () => {
    const content = ["```ts", "const a = 1;", "", "const b = 2;", "```", "", "After."].join("\n");
    const chunks = chunkReaderContent(content, 250);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toContain("const b = 2;");
  });
});

function fakeDeps(overrides: Partial<NoteReaderDeps> = {}): NoteReaderDeps {
  return {
    readNote: jest.fn(
      async () => "# Heading\n\nBody [[docs]] [web](https://example.com) ![pic](assets/p.png)\n",
    ),
    readBase: jest.fn(
      async () => "# Heading\n\nBody [[docs]] [web](https://example.com) ![pic](assets/p.png)\n",
    ),
    listNotes: jest.fn(async () => [...NOTES]),
    brokenLinks: jest.fn(async (): Promise<BrokenLink[]> => [
      { source: "index.md", target: "Gone", line: 2, kind: "wiki", text: "Gone" },
    ]),
    readFileBytes: jest.fn(async () => "aGk="),
    resolveDir: jest.fn(async () => "/vault"),
    onVaultEvent: jest.fn(() => ({ remove: jest.fn() })),
    ...overrides,
  };
}

function Probe({ deps }: { deps: NoteReaderDeps }) {
  const reader = useNoteReader("index.md", "/vault", deps);
  const note = reader.resolveHref("#wiki:docs");
  return (
    <Text>
      {[
        reader.content ?? "none",
        reader.modified ?? "null",
        reader.dir,
        note.type === "note" ? note.path : note.type,
        reader.brokenLinks ? `links:${reader.brokenLinks.length}` : "links:null",
      ].join("|")}
    </Text>
  );
}

describe("useNoteReader (mocked IPC)", () => {
  it("loads note_read + note_base + note_list and resolves wiki targets", async () => {
    const deps = fakeDeps();
    let tree!: TestRenderer.ReactTestRenderer;
    await TestRenderer.act(async () => {
      tree = TestRenderer.create(<Probe deps={deps} />);
    });
    await flush();
    const text = textOf(tree);
    expect(deps.readNote).toHaveBeenCalledWith("/vault", "index.md");
    expect(deps.readBase).toHaveBeenCalledWith("/vault", "index.md");
    expect(deps.listNotes).toHaveBeenCalledWith("/vault");
    expect(text).toContain("clean");
    expect(text).toContain("notes/docs.md");
    TestRenderer.act(() => tree.unmount());
  });

  it("reports modified / untracked and tolerates a failing note_base", async () => {
    for (const [base, expected] of [
      ["different", "modified"],
      [null, "untracked"],
    ] as const) {
      const deps = fakeDeps({ readBase: jest.fn(async () => base) });
      let tree!: TestRenderer.ReactTestRenderer;
      await TestRenderer.act(async () => {
        tree = TestRenderer.create(<Probe deps={deps} />);
      });
      await flush();
      expect(textOf(tree)).toContain(expected);
      TestRenderer.act(() => tree.unmount());
    }
    const deps = fakeDeps({
      readBase: jest.fn(async () => {
        throw { code: "io", message: "boom" };
      }),
    });
    let tree!: TestRenderer.ReactTestRenderer;
    await TestRenderer.act(async () => {
      tree = TestRenderer.create(<Probe deps={deps} />);
    });
    await flush();
    expect(textOf(tree)).toContain("Body");
    expect(textOf(tree)).toContain("null");
    TestRenderer.act(() => tree.unmount());
  });
});

async function renderReader(
  deps: NoteReaderDeps,
  callbacks: {
    onOpenNote?: (path: string, dir: string) => void;
    onOpenImage?: (src: string, alt: string, dir: string) => void;
    onOpenSource?: (source: string, line: number, dir: string) => void;
    onBack?: () => void;
    onOpenExternal?: (url: string) => void;
    onInsertImage?: () => Promise<string | null>;
    onEdit?: (path: string, dir: string) => void;
  } = {},
): Promise<TestRenderer.ReactTestRenderer> {
  markdownCapture.props = null;
  let tree!: TestRenderer.ReactTestRenderer;
  await TestRenderer.act(async () => {
    tree = TestRenderer.create(
      <ThemeProvider schemeOverride="light">
        <SafeAreaProvider
          initialMetrics={{
            frame: { x: 0, y: 0, width: 400, height: 800 },
            insets: { top: 0, right: 0, bottom: 0, left: 0 },
          }}
        >
          <NoteReader
            path="index.md"
            dirParam="/vault"
            deps={deps}
            onBack={callbacks.onBack ?? jest.fn()}
            onOpenNote={callbacks.onOpenNote ?? jest.fn()}
            onOpenImage={callbacks.onOpenImage ?? jest.fn()}
            onOpenSource={callbacks.onOpenSource ?? jest.fn()}
            onOpenExternal={callbacks.onOpenExternal ?? jest.fn()}
            onInsertImage={callbacks.onInsertImage}
            onEdit={callbacks.onEdit}
          />
        </SafeAreaProvider>
      </ThemeProvider>,
    );
  });
  await flush();
  return tree;
}

describe("NoteReader", () => {
  it("renders the note with header path and modified state, back works", async () => {
    const onBack = jest.fn();
    const deps = fakeDeps({ readBase: jest.fn(async () => "other") });
    const tree = await renderReader(deps, { onBack });
    const text = textOf(tree);
    expect(text).toContain("index.md");
    expect(text).toContain("Modified");
    expect(text).toContain("Body");
    expect(markdownCapture.props).not.toBeNull();
    await press(tree, "Back");
    expect(onBack).toHaveBeenCalledTimes(1);
    TestRenderer.act(() => tree.unmount());
  });

  it("the edit entry point hands the note and vault dir to the editor route", async () => {
    const onEdit = jest.fn();
    const tree = await renderReader(fakeDeps(), { onEdit });
    await press(tree, "Edit note");
    expect(onEdit).toHaveBeenCalledWith("index.md", "/vault");
    TestRenderer.act(() => tree.unmount());
  });

  it("markdown text component is selectable; chrome is not", async () => {
    const tree = await renderReader(fakeDeps());
    const textComponent = markdownCapture.props?.textcomponent as
      React.ComponentType<{ children?: string }> | undefined;
    expect(textComponent).toBeDefined();
    let probe!: TestRenderer.ReactTestRenderer;
    await TestRenderer.act(async () => {
      probe = TestRenderer.create(React.createElement(textComponent!, null, "hello"));
    });
    const texts = probe.root.findAllByType(Text);
    expect(texts.some((t) => t.props.selectable === true)).toBe(true);
    const headerPath = tree.root.findAllByType(Text).find((t) => t.props.children === "index.md");
    expect(headerPath?.props.selectable).not.toBe(true);
    TestRenderer.act(() => probe.unmount());
    TestRenderer.act(() => tree.unmount());
  });

  it("link presses navigate notes, open external/image, and flag unresolved", async () => {
    const onOpenNote = jest.fn();
    const onOpenExternal = jest.fn();
    const onOpenImage = jest.fn();
    const tree = await renderReader(fakeDeps(), { onOpenNote, onOpenExternal, onOpenImage });
    const onLinkPress = markdownCapture.props?.onLinkPress as
      ((url: string) => boolean) | undefined;
    expect(onLinkPress).toBeDefined();
    await TestRenderer.act(async () => {
      expect(onLinkPress!("#wiki:docs")).toBe(false);
    });
    expect(onOpenNote).toHaveBeenCalledWith("notes/docs.md", "/vault");
    await TestRenderer.act(async () => {
      onLinkPress!("https://example.com/x");
    });
    expect(onOpenExternal).toHaveBeenCalledWith("https://example.com/x");
    await TestRenderer.act(async () => {
      onLinkPress!("assets/pic.png");
    });
    expect(onOpenImage).toHaveBeenCalledWith("assets/pic.png", "", "/vault");
    await TestRenderer.act(async () => {
      onLinkPress!("#wiki:Gone");
    });
    await flush(2);
    expect(onOpenNote).toHaveBeenCalledTimes(1);
    expect(textOf(tree)).toContain("Unresolved link: Gone");
    TestRenderer.act(() => tree.unmount());
  });

  it("links panel lists broken_links and tapping one opens the source", async () => {
    const onOpenSource = jest.fn();
    const deps = fakeDeps();
    const tree = await renderReader(deps, { onOpenSource });
    await press(tree, "Links panel");
    await flush();
    expect(deps.brokenLinks).toHaveBeenCalledWith("/vault");
    expect(textOf(tree)).toContain("Gone");
    expect(deps.brokenLinks).toHaveBeenCalledTimes(1);
    await press(tree, "Open source index.md line 2");
    expect(onOpenSource).toHaveBeenCalledWith("index.md", 2, "/vault");
    TestRenderer.act(() => tree.unmount());
  });

  it("chunks a long note instead of one giant markdown render", async () => {
    const long = Array.from({ length: 3000 }, (_v, i) => `Paragraph ${i}.`).join("\n\n");
    const deps = fakeDeps({
      readNote: jest.fn(async () => long),
      readBase: jest.fn(async () => long),
    });
    const tree = await renderReader(deps);
    const text = textOf(tree);
    expect(text).toContain("Paragraph 0.");
    expect(text).toContain("Paragraph 2999.");
    const chunkText = String((markdownCapture.props?.children as string | undefined) ?? "");
    expect(chunkText.split("\n").length).toBeLessThanOrEqual(600);
    TestRenderer.act(() => tree.unmount());
  });

  it("insert image calls the caller and shows the returned snippet", async () => {
    const onInsertImage = jest.fn(async () => "![Shot](<assets/paste-1.png>)");
    const tree = await renderReader(fakeDeps(), { onInsertImage });
    await press(tree, "Insert image");
    expect(onInsertImage).toHaveBeenCalledTimes(1);
    expect(textOf(tree)).toContain("![Shot](<assets/paste-1.png>)");
    const snippet = tree.root
      .findAllByType(Text)
      .find((node) => node.props.children === "![Shot](<assets/paste-1.png>)");
    expect(snippet?.props.selectable).toBe(true);
    TestRenderer.act(() => tree.unmount());
  });

  it("shows an error notice when image insertion fails", async () => {
    const onInsertImage = jest.fn(async () => {
      throw { code: "vault", message: "No vault is open." };
    });
    const tree = await renderReader(fakeDeps(), { onInsertImage });
    await press(tree, "Insert image");
    expect(textOf(tree)).toContain("[vault] No vault is open.");
    TestRenderer.act(() => tree.unmount());
  });

  it("shows an error state with retry when note_read fails", async () => {
    const deps = fakeDeps({
      readNote: jest.fn(async () => {
        throw { code: "io", message: "disk gone" };
      }),
    });
    const tree = await renderReader(deps);
    expect(textOf(tree)).toContain("[io] disk gone");
    await press(tree, "Retry");
    expect(deps.readNote).toHaveBeenCalledTimes(2);
    TestRenderer.act(() => tree.unmount());
  });
});
