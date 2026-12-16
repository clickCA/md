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
import type { SearchHit } from "@md/shared";

import { NoteList } from "../src/notes/NoteList";
import { highlightSegments } from "../src/notes/SearchResults";
import { SEARCH_DEBOUNCE_MS, useNoteSearch, type NoteSearchDeps } from "../src/notes/useNoteSearch";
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

async function press(tree: TestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const found = tree.root.findAllByProps({ accessibilityLabel: label });
  const target = found.find((n) => typeof n.props.onPress === "function");
  if (!target) throw new Error(`no pressable with label "${label}"`);
  await TestRenderer.act(async () => {
    target.props.onPress();
  });
  await flush(2);
}

async function typeQuery(tree: TestRenderer.ReactTestRenderer, text: string): Promise<void> {
  const input = tree.root
    .findAllByProps({ accessibilityLabel: "Search notes" })
    .find((n) => typeof n.props.onChangeText === "function");
  if (!input) throw new Error("no search input");
  await TestRenderer.act(async () => {
    input.props.onChangeText(text);
  });
  await flush(2);
}

const kyotoHits: SearchHit[] = [
  {
    path: "alpha/kyoto.md",
    matches: [
      { line: 3, snippet: "Kyoto in spring" },
      { line: 9, snippet: "back to kyoto again" },
    ],
  },
];

let logSpy: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
  logSpy.mockRestore();
  jest.useRealTimers();
});

describe("highlightSegments", () => {
  it("highlights every case-insensitive occurrence of the query", () => {
    expect(highlightSegments("Kyoto and KYOTO again", "kyoto")).toEqual([
      { text: "Kyoto", highlighted: true },
      { text: " and ", highlighted: false },
      { text: "KYOTO", highlighted: true },
      { text: " again", highlighted: false },
    ]);
  });

  it("returns the snippet plain when the query is absent or empty", () => {
    expect(highlightSegments("spring bloom", "kyoto")).toEqual([
      { text: "spring bloom", highlighted: false },
    ]);
    expect(highlightSegments("spring bloom", "  ")).toEqual([
      { text: "spring bloom", highlighted: false },
    ]);
  });
});

function SearchProbe({ dir, deps }: { dir: string; deps: NoteSearchDeps }) {
  const search = useNoteSearch(dir, deps);
  return (
    <>
      <Text>
        {`hits=${search.hits.map((h) => h.path).join(",")}|err=${search.error ?? ""}|loading=${search.loading}|dur=${search.durationMs ?? ""}`}
      </Text>
      <Pressable accessibilityLabel="set-a" onPress={() => search.setQuery("a")} />
      <Pressable accessibilityLabel="set-ab" onPress={() => search.setQuery("ab")} />
      <Pressable accessibilityLabel="set-abc" onPress={() => search.setQuery("abc")} />
    </>
  );
}

describe("useNoteSearch (mocked IPC)", () => {
  it("makes no search call for an empty query", async () => {
    const deps: NoteSearchDeps = { searchNotes: jest.fn(async () => kyotoHits) };
    let tree!: TestRenderer.ReactTestRenderer;
    await TestRenderer.act(async () => {
      tree = TestRenderer.create(<SearchProbe dir="/v" deps={deps} />);
    });
    await advance(SEARCH_DEBOUNCE_MS * 5);
    expect(deps.searchNotes).not.toHaveBeenCalled();
    expect(textOf(tree)).toContain("hits=|err=|loading=false|dur=");
    TestRenderer.act(() => tree.unmount());
  });

  it("debounces rapid typing into one trimmed search and logs its duration", async () => {
    const deps: NoteSearchDeps = { searchNotes: jest.fn(async () => kyotoHits) };
    let tree!: TestRenderer.ReactTestRenderer;
    await TestRenderer.act(async () => {
      tree = TestRenderer.create(<SearchProbe dir="/v" deps={deps} />);
    });

    await press(tree, "set-a");
    await advance(100);
    await press(tree, "set-ab");
    await advance(100);
    await press(tree, "set-abc");
    await advance(SEARCH_DEBOUNCE_MS - 1);
    expect(deps.searchNotes).not.toHaveBeenCalled();

    await advance(1);
    expect(deps.searchNotes).toHaveBeenCalledTimes(1);
    expect(deps.searchNotes).toHaveBeenCalledWith("/v", "abc");
    const text = textOf(tree);
    expect(text).toContain("hits=alpha/kyoto.md");
    expect(text).toContain("loading=false");
    expect(text).toMatch(/dur=\d+/);
    expect(logSpy.mock.calls.flat().join(" ")).toMatch(/search_notes in \d+ms \(1 hits\)/);
    TestRenderer.act(() => tree.unmount());
  });

  it("surfaces search failures as a typed error line with no hits", async () => {
    const deps: NoteSearchDeps = {
      searchNotes: jest.fn(async () => {
        throw { code: "vault", message: "boom" };
      }),
    };
    let tree!: TestRenderer.ReactTestRenderer;
    await TestRenderer.act(async () => {
      tree = TestRenderer.create(<SearchProbe dir="/v" deps={deps} />);
    });
    await press(tree, "set-abc");
    await advance(SEARCH_DEBOUNCE_MS);
    const text = textOf(tree);
    expect(text).toContain("err=[vault] boom");
    expect(text).toContain("hits=|");
    expect(text).toContain("loading=false");
    TestRenderer.act(() => tree.unmount());
  });
});

describe("NoteList search wired in the drawer", () => {
  async function renderSearchList(
    searchNotes: NoteSearchDeps["searchNotes"],
    onOpenSearchHit: (path: string, line: number) => void = jest.fn(),
  ): Promise<TestRenderer.ReactTestRenderer> {
    let tree!: TestRenderer.ReactTestRenderer;
    await TestRenderer.act(async () => {
      tree = TestRenderer.create(
        <ThemeProvider schemeOverride="light">
          <NoteList
            dir="/v"
            notes={["alpha/kyoto.md", "top.md"]}
            loading={false}
            refreshing={false}
            loadError={null}
            onRefresh={jest.fn()}
            onOpenNote={jest.fn()}
            searchNotes={searchNotes}
            onOpenSearchHit={onOpenSearchHit}
          />
        </ThemeProvider>,
      );
    });
    await flush(2);
    return tree;
  }

  it("shows grouped hits with highlighted snippets; taps open at the match line", async () => {
    const onOpenSearchHit = jest.fn();
    const searchNotes = jest.fn(async () => kyotoHits);
    const tree = await renderSearchList(searchNotes, onOpenSearchHit);

    await typeQuery(tree, "kyoto");
    await advance(100);
    expect(searchNotes).not.toHaveBeenCalled();
    await advance(SEARCH_DEBOUNCE_MS - 100);

    expect(searchNotes).toHaveBeenCalledTimes(1);
    expect(searchNotes).toHaveBeenCalledWith("/v", "kyoto");
    const text = textOf(tree).replace(/\s+/g, " ");
    expect(text).toContain("kyoto");
    expect(text).toContain("Kyoto in spring");
    expect(text).toContain("back to kyoto again");
    expect(text).not.toContain("top");
    const highlighted = tree.root.findAll(
      (n) => typeof n.props.className === "string" && n.props.className.includes("bg-primary/25"),
    );
    expect(highlighted.length).toBeGreaterThan(0);

    await press(tree, "Open alpha/kyoto.md at line 9");
    expect(onOpenSearchHit).toHaveBeenCalledWith("alpha/kyoto.md", 9);

    await press(tree, "Open search result alpha/kyoto.md");
    expect(onOpenSearchHit).toHaveBeenCalledWith("alpha/kyoto.md", 3);
    TestRenderer.act(() => tree.unmount());
  });

  it("shows No matches when the engine returns no hits", async () => {
    const tree = await renderSearchList(jest.fn(async () => []));
    await typeQuery(tree, "zzz");
    await advance(SEARCH_DEBOUNCE_MS);
    expect(textOf(tree)).toContain("No matches.");
    TestRenderer.act(() => tree.unmount());
  });

  it("shows the typed error instead of No matches when search fails", async () => {
    const tree = await renderSearchList(
      jest.fn(async () => {
        throw { code: "io", message: "disk gone" };
      }),
    );
    await typeQuery(tree, "boom");
    await advance(SEARCH_DEBOUNCE_MS);
    const text = textOf(tree);
    expect(text).toContain("[io] disk gone");
    expect(text).not.toContain("No matches.");
    TestRenderer.act(() => tree.unmount());
  });

  it("clearing the query restores the tree without another search", async () => {
    const searchNotes = jest.fn(async () => kyotoHits);
    const tree = await renderSearchList(searchNotes);
    await typeQuery(tree, "kyoto");
    await advance(SEARCH_DEBOUNCE_MS);
    expect(searchNotes).toHaveBeenCalledTimes(1);

    await typeQuery(tree, "   ");
    await advance(SEARCH_DEBOUNCE_MS * 3);
    expect(searchNotes).toHaveBeenCalledTimes(1);
    expect(textOf(tree)).toContain("top");
    TestRenderer.act(() => tree.unmount());
  });
});
