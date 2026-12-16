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
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { CommitInfo, HistoryEntry } from "@md/shared";

import { buildRevisionDiff } from "../src/history/diffRows";
import { HistoryScreen } from "../src/history/HistoryScreen";
import type { HistoryDeps } from "../src/history/useHistory";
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
  await flush(4);
}

function hasLabel(tree: TestRenderer.ReactTestRenderer, label: string): boolean {
  return tree.root
    .findAllByProps({ accessibilityLabel: label })
    .some((n) => typeof n.props.onPress === "function");
}

const now = Math.floor(Date.now() / 1000);
const newer: HistoryEntry = {
  oid: "abc1234567890",
  message: "edit idea",
  author: "tester",
  time: now - 7300,
  change: "modified",
  path: "notes/a.md",
};
const older: HistoryEntry = {
  oid: "def4567890123",
  message: "create idea",
  author: "tester",
  time: now - 90000,
  change: "added",
  path: "notes/a.md",
};
const commit: CommitInfo = {
  oid: "abc1234567890",
  message: "snapshot one",
  author: "tester",
  time: now - 7300,
};

function makeDeps(overrides: Partial<HistoryDeps> = {}): HistoryDeps {
  return {
    noteHistory: jest.fn(async () => [newer, older]),
    vaultHistory: jest.fn(async () => [commit]),
    noteRevision: jest.fn(async () => "one\ntwo\nthree"),
    readCurrent: jest.fn(async () => "one\nTwo\nthree"),
    restoreNote: jest.fn(async () => undefined),
    restoreVault: jest.fn(async () => undefined),
    ...overrides,
  };
}

async function renderHistory(
  deps: HistoryDeps,
  path: string | null = "notes/a.md",
): Promise<TestRenderer.ReactTestRenderer> {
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
          <HistoryScreen dir="/v" path={path} deps={deps} onBack={jest.fn()} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  await flush();
  return tree;
}

describe("buildRevisionDiff", () => {
  it("builds numbered add/del/ctx rows under a hunk header with stats", () => {
    const diff = buildRevisionDiff("one\ntwo\nthree", "one\nTwo\nthree\nfour");
    expect(diff.additions).toBe(2);
    expect(diff.deletions).toBe(1);
    expect(diff.rows[0]).toEqual({ kind: "hunk", key: "hunk:0", text: "@@ -1,3 +1,4 @@" });
    const lines = diff.rows.filter((r) => r.kind === "line");
    expect(lines.map((r) => `${r.sign}${r.text}`)).toEqual([
      " one",
      "-two",
      "+Two",
      " three",
      "+four",
    ]);
    expect(lines[1]).toMatchObject({ oldNo: 2, newNo: null });
    expect(lines[2]).toMatchObject({ oldNo: null, newNo: 2 });
  });

  it("returns no rows when the revision matches the current text", () => {
    const diff = buildRevisionDiff("a\nb", "a\nb");
    expect(diff.rows).toEqual([]);
    expect(diff).toMatchObject({ additions: 0, deletions: 0 });
  });

  it("shows every revision line as removed when the note is gone", () => {
    const diff = buildRevisionDiff("a\nb", "");
    expect(diff).toMatchObject({ additions: 0, deletions: 2 });
    expect(diff.rows.filter((r) => r.kind === "line").map((r) => r.sign)).toEqual(["-", "-"]);
  });

  it("shows every current line as added against an empty revision", () => {
    const diff = buildRevisionDiff("", "a\nb");
    expect(diff).toMatchObject({ additions: 2, deletions: 0 });
    expect(diff.rows.filter((r) => r.kind === "line").map((r) => r.sign)).toEqual(["+", "+"]);
  });
});

describe("HistoryScreen note scope", () => {
  it("lists revisions newest first with relative timestamps", async () => {
    const deps = makeDeps();
    const tree = await renderHistory(deps);
    const text = textOf(tree);
    expect(text.indexOf("edit idea")).toBeLessThan(text.indexOf("create idea"));
    expect(text).toContain("2h ago");
    expect(text).toContain("1d ago");
    expect(text).toContain("abc1234");
    expect(deps.noteHistory).toHaveBeenCalledWith("/v", "notes/a.md");
    TestRenderer.act(() => tree.unmount());
  });

  it("opens a revision as a diff against the current text", async () => {
    const deps = makeDeps();
    const tree = await renderHistory(deps);
    await press(tree, "View revision edit idea");
    expect(deps.noteRevision).toHaveBeenCalledWith("/v", newer);
    expect(deps.readCurrent).toHaveBeenCalledWith("/v", "notes/a.md");
    const text = textOf(tree);
    expect(text).toContain("@@ -1,3 +1,3 @@");
    expect(text).toContain("two");
    expect(text).toContain("Two");
    expect(text).toContain("+1");
    expect(text).toContain("-1");
    TestRenderer.act(() => tree.unmount());
  });

  it("confirms before restoring, then refreshes the list", async () => {
    const deps = makeDeps();
    const tree = await renderHistory(deps);
    await press(tree, "View revision edit idea");
    await press(tree, "Restore");
    expect(deps.restoreNote).not.toHaveBeenCalled();
    await press(tree, "Really restore?");
    expect(deps.restoreNote).toHaveBeenCalledWith("/v", newer);
    expect(deps.noteHistory).toHaveBeenCalledTimes(2);
    const text = textOf(tree);
    expect(text).toContain("Restored notes/a.md from abc1234");
    expect(text).toContain("edit idea");
    TestRenderer.act(() => tree.unmount());
  });

  it("surfaces a stale refusal and re-arms the confirmation without refreshing", async () => {
    const deps = makeDeps({
      restoreNote: jest.fn(async () => {
        throw { code: "stale", message: "unsaved edits pending — sync first" };
      }),
    });
    const tree = await renderHistory(deps);
    await press(tree, "View revision edit idea");
    await press(tree, "Restore");
    await press(tree, "Really restore?");
    const text = textOf(tree);
    expect(text).toContain("[stale] unsaved edits pending — sync first");
    expect(text).toContain("two");
    expect(hasLabel(tree, "Restore")).toBe(true);
    expect(hasLabel(tree, "Really restore?")).toBe(false);
    expect(deps.noteHistory).toHaveBeenCalledTimes(1);
    TestRenderer.act(() => tree.unmount());
  });
});

describe("HistoryScreen vault scope", () => {
  it("warns before a snapshot restore, then refreshes the vault list", async () => {
    const deps = makeDeps();
    const tree = await renderHistory(deps);
    await press(tree, "Vault history scope");
    expect(textOf(tree)).toContain("snapshot one");
    await press(tree, "Restore snapshot abc1234");
    expect(deps.restoreVault).not.toHaveBeenCalled();
    expect(textOf(tree)).toContain("unsaved edits block the restore");
    await press(tree, "Really restore snapshot abc1234?");
    expect(deps.restoreVault).toHaveBeenCalledWith("/v", commit.oid);
    expect(deps.vaultHistory).toHaveBeenCalledTimes(2);
    expect(textOf(tree)).toContain("Vault restored to abc1234.");
    TestRenderer.act(() => tree.unmount());
  });

  it("surfaces the stale guard on vault restore and disarms", async () => {
    const deps = makeDeps({
      restoreVault: jest.fn(async () => {
        throw {
          code: "stale",
          message: "vault_restore refused: unsaved edits pending — sync first",
        };
      }),
    });
    const tree = await renderHistory(deps);
    await press(tree, "Vault history scope");
    await press(tree, "Restore snapshot abc1234");
    await press(tree, "Really restore snapshot abc1234?");
    const text = textOf(tree);
    expect(text).toContain("[stale] vault_restore refused");
    expect(hasLabel(tree, "Restore snapshot abc1234")).toBe(true);
    expect(deps.vaultHistory).toHaveBeenCalledTimes(1);
    TestRenderer.act(() => tree.unmount());
  });
});
