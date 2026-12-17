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
import { Modal } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { SearchHit } from "@md/shared";

import { SEARCH_DEBOUNCE_MS, type NoteSearchDeps } from "../src/notes/useNoteSearch";
import { CommandPalette } from "../src/palette/CommandPalette";
import {
  filterCommands,
  fuzzyScore,
  groupCommands,
  type PaletteCommand,
} from "../src/palette/commandPalette";
import { buildMobileCommands, type MobileCommandDeps } from "../src/palette/mobileCommands";
import { OverlayStackProvider } from "../src/shell/OverlayStackProvider";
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

async function advance(ms: number): Promise<void> {
  await TestRenderer.act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await flush(3);
}

function makeCommands(run = jest.fn()): PaletteCommand[] {
  return [
    { id: "browse", label: "Browse notes", group: "navigation", run },
    { id: "new", label: "New note", group: "note", run },
    { id: "daily", label: "Open today's note", group: "note", run },
    { id: "sync", label: "Sync now", group: "vault", run },
  ];
}

async function renderPalette({
  commands = makeCommands(),
  onOpenNote = jest.fn(),
  onClose = jest.fn(),
  searchNotes = jest.fn(async (_dir: string, _query: string) => [] as SearchHit[]),
  dir = "/v",
}: {
  commands?: PaletteCommand[];
  onOpenNote?: (path: string, line: number) => void;
  onClose?: () => void;
  searchNotes?: jest.Mock<Promise<SearchHit[]>, [string, string]>;
  dir?: string;
} = {}): Promise<TestRenderer.ReactTestRenderer> {
  const searchDeps: NoteSearchDeps = { searchNotes };
  let tree!: TestRenderer.ReactTestRenderer;
  await TestRenderer.act(async () => {
    tree = TestRenderer.create(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 400, height: 800 },
          insets: { top: 0, right: 0, bottom: 0, left: 0 },
        }}
      >
        <ThemeProvider schemeOverride="light">
          <OverlayStackProvider>
            <CommandPalette
              dir={dir}
              commands={commands}
              onOpenNote={onOpenNote}
              onClose={onClose}
              searchDeps={searchDeps}
            />
          </OverlayStackProvider>
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  await flush();
  return tree;
}

async function typeQuery(tree: TestRenderer.ReactTestRenderer, text: string): Promise<void> {
  const input = tree.root
    .findAllByProps({ accessibilityLabel: "Command palette search" })
    .find((node) => typeof node.props.onChangeText === "function");
  if (!input) throw new Error("no command palette input");
  await TestRenderer.act(async () => {
    input.props.onChangeText(text);
  });
  await flush(2);
}

async function press(tree: TestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const found = tree.root.findAllByProps({ accessibilityLabel: label });
  const target = found.find((node) => typeof node.props.onPress === "function");
  if (!target) throw new Error(`no pressable with label "${label}"`);
  await TestRenderer.act(async () => {
    target.props.onPress();
  });
  await flush(2);
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("fuzzyScore / filterCommands", () => {
  it("matches subsequences, rejects misses and matches everything on an empty query", () => {
    expect(fuzzyScore("Sync now", "snw")).not.toBeNull();
    expect(fuzzyScore("Sync now", "xyz")).toBeNull();
    expect(fuzzyScore("Sync now", "  ")).toBe(0);
  });

  it("prefers contiguous word-boundary matches over scattered ones", () => {
    expect(fuzzyScore("Sync now", "sync")!).toBeGreaterThan(fuzzyScore("Sync now", "nc")!);
  });

  it("filters and ranks commands, keeping the original order on an empty query", () => {
    const commands = makeCommands();
    expect(filterCommands(commands, "").map((c) => c.id)).toEqual([
      "browse",
      "new",
      "daily",
      "sync",
    ]);
    expect(filterCommands(commands, "sync").map((c) => c.id)).toEqual(["sync"]);
    expect(filterCommands(commands, "nt").map((c) => c.id)).toEqual(["new", "browse", "daily"]);
    expect(filterCommands(commands, "zzz")).toEqual([]);
  });

  it("groups in navigation, note, vault order and drops empty groups", () => {
    expect(groupCommands(makeCommands()).map((s) => s.title)).toEqual([
      "Navigation",
      "Note actions",
      "Vault actions",
    ]);
    const onlySync = makeCommands().filter((c) => c.id === "sync");
    expect(groupCommands(onlySync)).toEqual([
      { group: "vault", title: "Vault actions", commands: onlySync },
    ]);
  });
});

describe("CommandPalette", () => {
  it("renders the grouped mobile command sections", async () => {
    const tree = await renderPalette();
    const text = textOf(tree);
    expect(text).toContain("Navigation");
    expect(text).toContain("Note actions");
    expect(text).toContain("Vault actions");
    expect(text).toContain("Sync now");
  });

  it("fuzzy-filters the visible commands as the query changes", async () => {
    const tree = await renderPalette();
    await typeQuery(tree, "sync");
    let text = textOf(tree);
    expect(text).toContain("Sync now");
    expect(text).not.toContain("New note");
    expect(text).not.toContain("Browse notes");

    await typeQuery(tree, "brw");
    text = textOf(tree);
    expect(text).toContain("Browse notes");
    expect(text).not.toContain("Sync now");
  });

  it("dispatches the highlighted command and closes", async () => {
    const run = jest.fn();
    const onClose = jest.fn();
    const tree = await renderPalette({ commands: makeCommands(run), onClose });

    await press(tree, "New note");

    expect(run).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("lists search_notes hits and opens the note at its first match", async () => {
    const onOpenNote = jest.fn();
    const onClose = jest.fn();
    const hit: SearchHit = {
      path: "alpha/kyoto.md",
      matches: [{ line: 3, snippet: "Kyoto in spring" }],
    };
    const searchNotes = jest.fn(async (_dir: string, _query: string) => [hit]);
    const tree = await renderPalette({ onOpenNote, onClose, searchNotes });

    await typeQuery(tree, "kyoto");
    await advance(SEARCH_DEBOUNCE_MS);

    expect(searchNotes).toHaveBeenCalledWith("/v", "kyoto");
    expect(textOf(tree)).toContain("in spring");

    await press(tree, "kyoto");
    expect(onOpenNote).toHaveBeenCalledWith("alpha/kyoto.md", 3);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on the modal back request", async () => {
    const onClose = jest.fn();
    const tree = await renderPalette({ onClose });
    const modal = tree.root.findByType(Modal);
    await TestRenderer.act(async () => {
      modal.props.onRequestClose();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("buildMobileCommands", () => {
  function makeDeps(): MobileCommandDeps {
    return {
      openNoteBrowser: jest.fn(),
      openVaults: jest.fn(),
      openVaultHistory: jest.fn(),
      createNote: jest.fn(),
      openDailyNote: jest.fn(),
      refreshNotes: jest.fn(),
      syncNow: jest.fn(),
    };
  }

  it("registers the available mobile command set with no agent/AI entries", () => {
    const commands = buildMobileCommands(makeDeps());
    expect(commands.map((c) => c.id)).toEqual([
      "browse-notes",
      "switch-vault",
      "vault-history",
      "new-note",
      "daily-note",
      "refresh-notes",
      "sync-now",
    ]);
    expect(commands.some((c) => /^(agent|ai)[-_]/i.test(c.id) || /\bAI\b/.test(c.label))).toBe(
      false,
    );
  });

  it("wires every command to its route or IPC handler", async () => {
    const deps = makeDeps();
    const commands = buildMobileCommands(deps);
    const byId = new Map(commands.map((c) => [c.id, c]));
    const expected: Array<[string, keyof MobileCommandDeps]> = [
      ["browse-notes", "openNoteBrowser"],
      ["switch-vault", "openVaults"],
      ["vault-history", "openVaultHistory"],
      ["new-note", "createNote"],
      ["daily-note", "openDailyNote"],
      ["refresh-notes", "refreshNotes"],
      ["sync-now", "syncNow"],
    ];
    for (const [id, dep] of expected) {
      await byId.get(id)!.run();
      expect(deps[dep]).toHaveBeenCalledTimes(1);
    }
  });
});
