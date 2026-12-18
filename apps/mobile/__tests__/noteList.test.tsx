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

import TestRenderer from "react-test-renderer";
import type { ReactTestRendererJSON } from "react-test-renderer";
import { Pressable, Text } from "react-native";

import { flattenNoteTree } from "../src/notes/groupNotes";
import { NoteList } from "../src/notes/NoteList";
import { useNoteList, type NoteListDeps } from "../src/notes/useNoteList";
import type { VaultEvent } from "../src/lib/ipc";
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
    // eslint-disable-next-line no-await-in-loop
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
  await flush(2);
}

describe("flattenNoteTree (mirrors FileTree buildTree order)", () => {
  it("puts folders before files at each level, sorted by name", () => {
    const rows = flattenNoteTree([
      "zebra.md",
      "alpha/b.md",
      "alpha/a.md",
      "Beta.md",
      "alpha/sub/deep.md",
      "a-folder/x.md",
    ]);
    expect(rows.map((r) => `${r.kind}:${r.path}`)).toEqual([
      "folder:a-folder",
      "file:a-folder/x.md",
      "folder:alpha",
      "folder:alpha/sub",
      "file:alpha/sub/deep.md",
      "file:alpha/a.md",
      "file:alpha/b.md",
      "file:Beta.md",
      "file:zebra.md",
    ]);
  });

  it("strips .md for display names and tracks depth", () => {
    const rows = flattenNoteTree(["alpha/sub/deep.md"]);
    expect(rows).toEqual([
      {
        kind: "folder",
        key: "folder:alpha",
        path: "alpha",
        name: "alpha",
        depth: 0,
        collapsed: false,
      },
      {
        kind: "folder",
        key: "folder:alpha/sub",
        path: "alpha/sub",
        name: "sub",
        depth: 1,
        collapsed: false,
      },
      {
        kind: "file",
        key: "file:alpha/sub/deep.md",
        path: "alpha/sub/deep.md",
        name: "deep",
        depth: 2,
      },
    ]);
  });

  it("hides children of collapsed folders, like FileTree", () => {
    const rows = flattenNoteTree(["alpha/a.md", "alpha/sub/deep.md", "top.md"], new Set(["alpha"]));
    expect(rows.map((r) => `${r.kind}:${r.path}`)).toEqual(["folder:alpha", "file:top.md"]);
    expect(rows[0]).toMatchObject({ collapsed: true });
  });

  it("sorts names with localeCompare like buildTree", () => {
    const rows = flattenNoteTree(["b.md", "A.md", "a2.md"]);
    expect(rows.map((r) => r.name)).toEqual(["A", "a2", "b"]);
  });
});

function Probe({ dir, deps }: { dir: string; deps: NoteListDeps }) {
  const list = useNoteList(dir, deps);
  return (
    <>
      <Text>
        {list.notes.join(",")}
        {list.error ? `|${list.error}` : ""}
        {list.loading ? "|loading" : ""}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="refresh-probe"
        onPress={list.refresh}
      />
    </>
  );
}

async function pressRefresh(tree: TestRenderer.ReactTestRenderer): Promise<void> {
  const found = tree.root.findAllByProps({ accessibilityLabel: "refresh-probe" });
  const target = found.find((n) => typeof n.props.onPress === "function");
  if (!target) throw new Error("no refresh probe pressable");
  await TestRenderer.act(async () => {
    target.props.onPress();
  });
  await flush(2);
}

describe("useNoteList (mocked IPC)", () => {
  it("loads note_list for the dir, opens a session, and refreshes on externalChanges", async () => {
    let listener: ((event: VaultEvent) => void) | null = null;
    const removed = jest.fn();
    const batches = [["a.md"], ["a.md", "b.md"]];
    let call = 0;
    const deps: NoteListDeps = {
      listNotes: jest.fn(async () => batches[Math.min(call++, batches.length - 1)]),
      openSession: jest.fn(async (dir: string) => dir),
      onVaultEvent: jest.fn((fn) => {
        listener = fn;
        return { remove: removed };
      }),
    };
    let tree!: TestRenderer.ReactTestRenderer;
    await TestRenderer.act(async () => {
      tree = TestRenderer.create(<Probe dir="/v" deps={deps} />);
    });
    await flush();

    expect(deps.openSession).toHaveBeenCalledWith("/v");
    expect(deps.listNotes).toHaveBeenCalledTimes(1);
    expect(textOf(tree)).toContain("a.md");

    await TestRenderer.act(async () => {
      listener?.({ type: "noteStale", path: "a.md" });
    });
    await flush(2);
    expect(deps.listNotes).toHaveBeenCalledTimes(1);

    await TestRenderer.act(async () => {
      listener?.({ type: "externalChanges", paths: ["b.md"] });
    });
    await flush();
    expect(deps.listNotes).toHaveBeenCalledTimes(2);
    expect(textOf(tree)).toContain("a.md,b.md");

    await pressRefresh(tree);
    expect(deps.listNotes).toHaveBeenCalledTimes(3);

    TestRenderer.act(() => tree.unmount());
    expect(removed).toHaveBeenCalledTimes(1);
  });

  it("surfaces list failures as a typed error line and keeps stale notes", async () => {
    const deps: NoteListDeps = {
      listNotes: jest.fn(async () => {
        throw { code: "vault", message: "not a vault" };
      }),
      openSession: jest.fn(async (dir: string) => dir),
      onVaultEvent: jest.fn(() => ({ remove: jest.fn() })),
    };
    let tree!: TestRenderer.ReactTestRenderer;
    await TestRenderer.act(async () => {
      tree = TestRenderer.create(<Probe dir="/v" deps={deps} />);
    });
    await flush();
    expect(textOf(tree)).toContain("|[vault] not a vault");
    expect(textOf(tree)).not.toContain("|loading");
    TestRenderer.act(() => tree.unmount());
  });
});

describe("NoteList rendering", () => {
  async function renderList(
    notes: string[],
    onOpenNote: (path: string) => void = jest.fn(),
  ): Promise<TestRenderer.ReactTestRenderer> {
    let tree!: TestRenderer.ReactTestRenderer;
    await TestRenderer.act(async () => {
      tree = TestRenderer.create(
        <ThemeProvider schemeOverride="light">
          <NoteList
            notes={notes}
            loading={false}
            refreshing={false}
            loadError={null}
            onRefresh={jest.fn()}
            onOpenNote={onOpenNote}
          />
        </ThemeProvider>,
      );
    });
    await flush(2);
    return tree;
  }

  it("renders folder headers with files under them and a search stub", async () => {
    const tree = await renderList(["alpha/a.md", "alpha/b.md", "top.md"]);
    const text = textOf(tree);
    expect(text).toContain("alpha");
    expect(text).toContain("top");
    const search = tree.root.findAllByProps({ accessibilityLabel: "Search notes" });
    expect(search.some((n) => n.props.placeholder === "Search notes")).toBe(true);
    const input = search.find((n) => typeof n.props.onChangeText === "function");
    // The drawer field must own its vertical alignment: Android's EditText
    // padding clips the text against the top edge of the fixed row otherwise.
    expect(input?.props.style).toMatchObject({
      paddingVertical: 0,
      textAlignVertical: "center",
      includeFontPadding: false,
    });
    expect(input?.props.underlineColorAndroid).toBe("transparent");
    expect(input?.props.autoCapitalize).toBe("none");
    TestRenderer.act(() => tree.unmount());
  });

  it("collapsing a folder hides its notes; selecting one opens it and marks it selected", async () => {
    const onOpenNote = jest.fn(() => undefined);
    const tree = await renderList(["alpha/kyoto.md", "top.md"], onOpenNote);

    await press(tree, "Toggle folder alpha");
    expect(textOf(tree)).not.toContain("kyoto");
    expect(textOf(tree)).toContain("top");

    await press(tree, "Open note top.md");
    expect(onOpenNote).toHaveBeenCalledWith("top.md");
    const selected = tree.root
      .findAllByProps({ accessibilityLabel: "Open note top.md" })
      .find((n) => n.props.accessibilityState?.selected === true);
    expect(selected).toBeDefined();

    TestRenderer.act(() => tree.unmount());
  });

  it("shows the FileTree empty message when the vault has no notes", async () => {
    const tree = await renderList([]);
    expect(textOf(tree)).toContain("No notes yet. Create one to get started.");
    TestRenderer.act(() => tree.unmount());
  });
});
