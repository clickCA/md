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
import type { Status, SyncResult } from "@md/shared";

import type { VaultEvent } from "../src/lib/ipc";
import { OverlayStackProvider } from "../src/shell/OverlayStackProvider";
import { SyncPanel } from "../src/sync/SyncPanel";
import type { SyncPanelDeps } from "../src/sync/useSyncPanel";
import { ThemeProvider } from "../src/theme/ThemeProvider";

type JsonNode = ReactTestRendererJSON | ReactTestRendererJSON[] | string | null;

jest.setTimeout(20000);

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

async function type(
  tree: TestRenderer.ReactTestRenderer,
  label: string,
  value: string,
): Promise<void> {
  const found = tree.root.findAllByProps({ accessibilityLabel: label });
  const target = found.find((n) => typeof n.props.onChangeText === "function");
  if (!target) throw new Error(`no text input with label "${label}"`);
  await TestRenderer.act(async () => {
    target.props.onChangeText(value);
  });
  await flush(2);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const STATUS: Status = {
  root: "/v",
  head: "aaaaaaa111",
  remoteMain: "aaaaaaa111",
  pending: false,
  syncExcluded: false,
  conflicts: [],
  lastRun: null,
};

const GIT_STATE = {
  remoteUrl: "https://example.com/v.git",
  branch: "main",
  head: "aaaaaaa111",
  remote: "aaaaaaa111",
  relation: "in-sync",
};

const SYNC_OK: SyncResult = {
  action: "up-to-date",
  head: "aaaaaaa111",
  remote: "aaaaaaa111",
  conflicts: [],
};

interface TestDeps {
  openSession: jest.Mock;
  closeSession: jest.Mock;
  invoke: jest.Mock;
  sessionInvoke: jest.Mock;
  onVaultEvent: jest.Mock;
  loadCredentials: jest.Mock;
  saveCredentials: jest.Mock;
  emit(event: VaultEvent): void;
}

function makeDeps(overrides: Partial<Omit<TestDeps, "emit">> = {}): TestDeps {
  let listener: ((event: VaultEvent) => void) | null = null;
  return {
    openSession: jest.fn(async (dir: string) => dir),
    closeSession: jest.fn(async () => undefined),
    invoke: jest.fn(async (command: string) => {
      if (command === "git_state_cmd") return GIT_STATE;
      throw { code: "internal", message: `unexpected invoke ${command}` };
    }),
    sessionInvoke: jest.fn(async (command: string) => {
      if (command === "vault_status") return STATUS;
      if (command === "vault_sync") return SYNC_OK;
      throw { code: "internal", message: `unexpected sessionInvoke ${command}` };
    }),
    onVaultEvent: jest.fn((l: (event: VaultEvent) => void) => {
      listener = l;
      return { remove: jest.fn() };
    }),
    loadCredentials: jest.fn(async () => null),
    saveCredentials: jest.fn(async () => undefined),
    emit(event: VaultEvent) {
      listener?.(event);
    },
    ...overrides,
  };
}

async function renderPanel(deps: TestDeps): Promise<{
  tree: TestRenderer.ReactTestRenderer;
  onOpen: jest.Mock;
  onBack: jest.Mock;
}> {
  const onOpen = jest.fn();
  const onBack = jest.fn();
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
          <OverlayStackProvider>
            <SyncPanel
              dir="/v"
              deps={deps as unknown as SyncPanelDeps}
              onBack={onBack}
              onOpen={onOpen}
            />
          </OverlayStackProvider>
        </SafeAreaProvider>
      </ThemeProvider>,
    );
  });
  await flush();
  return { tree, onOpen, onBack };
}

describe("SyncPanel status (#148)", () => {
  test("renders head, remote, relation, cleanliness and selective sync", async () => {
    const { tree } = await renderPanel(makeDeps());
    const text = textOf(tree);
    expect(text).toContain("main aaaaaaa");
    expect(text).toContain("up to date");
    expect(text).toContain("origin/main aaaaaaa");
    expect(text).toContain("Working tree clean");
    expect(text).toContain("Excluded files stay out of sync");
    TestRenderer.act(() => tree.unmount());
  });

  test("flags uncommitted changes and lists the last sync journal", async () => {
    const deps = makeDeps({
      sessionInvoke: jest.fn(async (command: string) =>
        command === "vault_status"
          ? {
              ...STATUS,
              pending: true,
              lastRun: {
                id: 3,
                startedAt: String(Math.floor(Date.now() / 1000) - 120),
                finishedAt: String(Math.floor(Date.now() / 1000) - 60),
                outcome: "pushed",
                events: [["fetching", String(Math.floor(Date.now() / 1000) - 119)]],
              },
            }
          : SYNC_OK,
      ),
    });
    const { tree } = await renderPanel(deps);
    const text = textOf(tree);
    expect(text).toContain("Uncommitted changes");
    expect(text).toContain("Recent sync");
    expect(text).toContain("pushed");
    expect(text).toContain("Fetching");
    TestRenderer.act(() => tree.unmount());
  });
});

describe("Sync now (#148)", () => {
  test("streams phases from onVaultEvent and only reports success when the run settles", async () => {
    const gate = deferred<SyncResult>();
    const deps = makeDeps({
      sessionInvoke: jest.fn(async (command: string) => {
        if (command === "vault_status") return STATUS;
        if (command === "vault_sync") return gate.promise;
        throw { code: "internal", message: command };
      }),
    });
    const { tree } = await renderPanel(deps);

    await press(tree, "Sync now");
    expect(textOf(tree)).toContain("Starting…");
    expect(textOf(tree)).not.toContain("Sync finished");

    await TestRenderer.act(async () => {
      deps.emit({ type: "syncPhase", phase: "fetching" });
    });
    expect(textOf(tree)).toContain("Fetching remote…");
    expect(textOf(tree)).not.toContain("Sync finished");

    await TestRenderer.act(async () => {
      gate.resolve(SYNC_OK);
    });
    await flush();
    const text = textOf(tree);
    expect(text).toContain("Sync finished");
    expect(text).toContain("up-to-date");
    const syncCall = deps.sessionInvoke.mock.calls.find(([command]) => command === "vault_sync");
    expect(syncCall?.[1]).toEqual({});
    TestRenderer.act(() => tree.unmount());
  });

  test("an auth failure is typed distinctly and sign-in retries with the saved pair", async () => {
    let stored: { username: string; password: string } | null = null;
    let attempts = 0;
    const deps = makeDeps({
      sessionInvoke: jest.fn(
        async (command: string, args?: Record<string, unknown>): Promise<unknown> => {
          if (command === "vault_status") return STATUS;
          if (command === "vault_sync") {
            attempts += 1;
            if (attempts === 1) throw { code: "auth", message: "authentication required" };
            expect(args).toEqual({ credentials: stored });
            return SYNC_OK;
          }
          throw { code: "internal", message: command };
        },
      ),
      loadCredentials: jest.fn(async () => stored),
      saveCredentials: jest.fn(async (pair: { username: string; password: string }) => {
        stored = pair;
      }),
    });
    const { tree } = await renderPanel(deps);

    await press(tree, "Sync now");
    const failed = textOf(tree);
    expect(failed).toContain("Sync failed [auth]");
    expect(failed).toContain("Sign in to sync");

    await type(tree, "Username", "octocat");
    await type(tree, "Password", "secret-token-123");
    await press(tree, "Sign in & sync");

    expect(deps.saveCredentials).toHaveBeenCalledWith({
      username: "octocat",
      password: "secret-token-123",
    });
    expect(textOf(tree)).toContain("Sync finished");
    // The token never reaches rendered text.
    expect(textOf(tree)).not.toContain("secret-token-123");
    TestRenderer.act(() => tree.unmount());
  });

  test("cancel stops following the run and a late result cannot claim success", async () => {
    const gate = deferred<SyncResult>();
    const deps = makeDeps({
      sessionInvoke: jest.fn(async (command: string) => {
        if (command === "vault_status") return STATUS;
        if (command === "vault_sync") return gate.promise;
        throw { code: "internal", message: command };
      }),
    });
    const { tree } = await renderPanel(deps);

    await press(tree, "Sync now");
    await press(tree, "Cancel sync");
    await TestRenderer.act(async () => {
      gate.resolve(SYNC_OK);
    });
    await flush();
    const text = textOf(tree);
    expect(text).toContain("Cancelled following this run");
    expect(text).not.toContain("Sync finished");
    TestRenderer.act(() => tree.unmount());
  });
});

describe("Conflicts (#148)", () => {
  const conflict = {
    path: "note.md",
    conflictCopy: "note (conflict copy).md",
    winner: "last-writer",
    at: "2026-12-16T00:00:00Z",
  };

  function conflictDeps(): TestDeps {
    return makeDeps({
      invoke: jest.fn(async (command: string, args?: Record<string, unknown>) => {
        if (command === "git_state_cmd") return GIT_STATE;
        if (command === "note_read") {
          return args?.path === "note.md" ? "one\ntwo\n" : "one\nTwo\n";
        }
        throw { code: "internal", message: command };
      }),
      sessionInvoke: jest.fn(async (command: string) => {
        if (command === "vault_status") return { ...STATUS, conflicts: [conflict] };
        throw { code: "internal", message: command };
      }),
    });
  }

  test("lists the preserved copies and opens either side in the reader", async () => {
    const { tree, onOpen } = await renderPanel(conflictDeps());
    const text = textOf(tree);
    expect(text).toContain("1 conflict");
    expect(text).toContain("note.md");
    expect(text).toContain("note (conflict copy).md");
    expect(text).toContain("winner: last-writer");

    await press(tree, "Open conflict copy note (conflict copy).md");
    expect(onOpen).toHaveBeenCalledWith("note (conflict copy).md");
    await press(tree, "Open note note.md");
    expect(onOpen).toHaveBeenCalledWith("note.md");
    TestRenderer.act(() => tree.unmount());
  });

  test("diffs the kept winner against the conflict copy", async () => {
    const deps = conflictDeps();
    const { tree } = await renderPanel(deps);
    await press(tree, "View diff note.md");

    expect(deps.invoke).toHaveBeenCalledWith("note_read", { dir: "/v", path: "note.md" });
    expect(deps.invoke).toHaveBeenCalledWith("note_read", {
      dir: "/v",
      path: "note (conflict copy).md",
    });
    const text = textOf(tree);
    expect(text).toContain("@@ -1,3 +1,3 @@");
    expect(text).toContain("- two");
    expect(text).toContain("+ Two");
    expect(text).toContain("kept winner");
    expect(text).toContain("hide diff");

    await press(tree, "View diff note.md");
    expect(textOf(tree)).toContain("view diff");
    TestRenderer.act(() => tree.unmount());
  });
});

describe("Selective sync toggle (#148)", () => {
  test("flips the flag through vault_set_sync_excluded and reloads status", async () => {
    let excluded = false;
    const deps = makeDeps({
      invoke: jest.fn(async (command: string, args?: Record<string, unknown>) => {
        if (command === "git_state_cmd") return GIT_STATE;
        if (command === "vault_set_sync_excluded") {
          excluded = Boolean(args?.on);
          return { ...STATUS, syncExcluded: excluded };
        }
        throw { code: "internal", message: command };
      }),
      sessionInvoke: jest.fn(async (command: string) => {
        if (command === "vault_status") return { ...STATUS, syncExcluded: excluded };
        throw { code: "internal", message: command };
      }),
    });
    const { tree } = await renderPanel(deps);
    expect(textOf(tree)).toContain("Excluded files stay out of sync");

    await press(tree, "Toggle selective sync");
    expect(deps.invoke).toHaveBeenCalledWith("vault_set_sync_excluded", { dir: "/v", on: true });
    expect(textOf(tree)).toContain("Syncing excluded files too");
    TestRenderer.act(() => tree.unmount());
  });
});

describe("Process death recovery (#157)", () => {
  const unfinishedJournal = {
    id: 7,
    startedAt: String(Math.floor(Date.now() / 1000) - 120),
    finishedAt: null,
    outcome: null,
    events: [["fetching", String(Math.floor(Date.now() / 1000) - 119)]] as [string, string][],
  };

  test("an unfinished journal row reads as interrupted, and the next sync converges", async () => {
    const deps = makeDeps({
      sessionInvoke: jest.fn(async (command: string) => {
        if (command === "vault_status") return { ...STATUS, lastRun: unfinishedJournal };
        if (command === "vault_sync") return SYNC_OK;
        throw { code: "internal", message: command };
      }),
    });
    const { tree } = await renderPanel(deps);
    const text = textOf(tree);
    expect(text).toContain("interrupted");
    expect(text).not.toContain("running");

    await press(tree, "Sync now");
    expect(textOf(tree)).toContain("Sync finished");
    TestRenderer.act(() => tree.unmount());
  });

  test("a failed session open is recovered by Refresh", async () => {
    const deps = makeDeps({
      openSession: jest
        .fn()
        .mockRejectedValueOnce({ code: "vault", message: "session is stale" })
        .mockResolvedValueOnce("/v"),
    });
    const { tree } = await renderPanel(deps);
    expect(textOf(tree)).toContain("[vault] session is stale");

    await press(tree, "Refresh status");
    const text = textOf(tree);
    expect(text).toContain("main aaaaaaa");
    expect(text).not.toContain("session is stale");
    expect(deps.openSession).toHaveBeenCalledTimes(2);
    TestRenderer.act(() => tree.unmount());
  });

  test("a run cut off by process death never reports success", async () => {
    const gate = deferred<SyncResult>();
    const deps = makeDeps({
      sessionInvoke: jest.fn(async (command: string) => {
        if (command === "vault_status") return STATUS;
        if (command === "vault_sync") return gate.promise;
        throw { code: "internal", message: command };
      }),
    });
    const { tree } = await renderPanel(deps);
    await press(tree, "Sync now");
    expect(textOf(tree)).toContain("Starting…");

    TestRenderer.act(() => tree.unmount());
    await TestRenderer.act(async () => {
      gate.resolve(SYNC_OK);
    });

    const relaunched = await renderPanel(makeDeps());
    expect(textOf(relaunched.tree)).not.toContain("Sync finished");
    TestRenderer.act(() => relaunched.tree.unmount());
  });
});
