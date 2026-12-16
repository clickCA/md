jest.mock("../src/lib/ipc", () => ({
  vaultIpc: { invoke: jest.fn() },
  toVaultError: (error: unknown) => {
    if (typeof error === "object" && error !== null) {
      const { code, message } = error as { code?: unknown; message?: unknown };
      return {
        code: typeof code === "string" ? code : "internal",
        message: typeof message === "string" ? message : "vault-ffi call failed",
      };
    }
    return { code: "internal", message: String(error) };
  },
}));

import { Alert } from "react-native";
import TestRenderer from "react-test-renderer";
import type { ReactTestRendererJSON } from "react-test-renderer";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { Branches, GitState, Remotes } from "@md/shared";

import { GitPanelScreen } from "../src/git/GitPanelScreen";
import { vaultIpc } from "../src/lib/ipc";
import { ThemeProvider } from "../src/theme/ThemeProvider";

const invoke = (vaultIpc as unknown as { invoke: jest.Mock }).invoke;

const DIR = "/data/files/vaults/notes";

const STATE: GitState = {
  remoteUrl: "https://example.com/notes.git",
  branch: "main",
  head: "abcdef1234567890",
  remote: "abcdef1234567890",
  relation: "in-sync",
};
const BRANCHES: Branches = { current: "main", branches: ["feature", "main"] };
const REMOTES: Remotes = {
  primary: "origin",
  remotes: [
    { name: "origin", url: "https://example.com/notes.git", primary: true, relation: "in-sync" },
    { name: "backup", url: "https://example.com/backup.git", primary: false, relation: "ahead" },
  ],
};

type Handler = (args: Record<string, unknown>) => unknown;

function install(handlers: Record<string, Handler> = {}) {
  const all: Record<string, Handler> = {
    git_state_cmd: () => STATE,
    git_branches: () => BRANCHES,
    git_remotes: () => REMOTES,
    vault_status: () => ({ pending: false }),
    ...handlers,
  };
  invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
    const handler = all[command];
    if (!handler) throw Object.assign(new Error(`unexpected ${command}`), { code: "internal" });
    return handler(args);
  });
}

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
}

async function renderPanel(): Promise<TestRenderer.ReactTestRenderer> {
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
          <GitPanelScreen dir={DIR} onBack={jest.fn()} />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  await flush();
  return tree;
}

function alertSpy(): jest.SpyInstance {
  return jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
}

async function pressAlertButton(spy: jest.SpyInstance, label: string): Promise<void> {
  const buttons = spy.mock.calls.at(-1)?.[2] as
    { text?: string; onPress?: () => void }[] | undefined;
  const button = buttons?.find((b) => b.text === label);
  if (!button?.onPress) throw new Error(`no alert button "${label}"`);
  await TestRenderer.act(async () => {
    button.onPress?.();
  });
  await flush(4);
}

function calls(command: string): Record<string, unknown>[] {
  return invoke.mock.calls
    .filter(([name]) => name === command)
    .map(([, args]) => args as Record<string, unknown>);
}

beforeEach(() => {
  invoke.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("GitPanelScreen", () => {
  it("shows the current branch, head, relation, branches and remotes", async () => {
    install();
    const tree = await renderPanel();
    const text = textOf(tree);

    expect(calls("git_state_cmd")).toEqual([{ dir: DIR }]);
    expect(calls("git_branches")).toEqual([{ dir: DIR }]);
    expect(calls("git_remotes")).toEqual([{ dir: DIR }]);
    expect(text).toContain("main");
    expect(text).toContain("abcdef1");
    expect(text).toContain("in-sync");
    expect(text).toContain("feature");
    expect(text).toContain("origin");
    expect(text).toContain("backup");
  });

  it("creates a branch and lists it", async () => {
    install({
      git_branch_create: () => ({ current: "main", branches: ["feature", "main", "new-branch"] }),
    });
    const tree = await renderPanel();

    await press(tree, "New branch");
    await type(tree, "New branch name", "new-branch");
    await press(tree, "Create branch");

    expect(calls("git_branch_create")).toEqual([{ dir: DIR, name: "new-branch" }]);
    expect(textOf(tree)).toContain("new-branch");
  });

  it("switches branches and reflects the new state", async () => {
    let current = "main";
    install({
      git_branch_switch: () => {
        current = "feature";
        return { ...STATE, branch: "feature", head: "fedcba9876543210" };
      },
      git_branches: () => ({ current, branches: ["feature", "main"] }),
    });
    const tree = await renderPanel();

    await press(tree, "Switch to branch feature");

    expect(calls("git_branch_switch")).toEqual([{ dir: DIR, name: "feature" }]);
    const text = textOf(tree);
    expect(text).toContain("feature");
    expect(text).toContain("fedcba9");
  });

  it("confirms before switching with a dirty tree", async () => {
    install({
      vault_status: () => ({ pending: true }),
      git_branch_switch: () => ({ ...STATE, branch: "feature" }),
    });
    const alert = alertSpy();
    const tree = await renderPanel();

    await press(tree, "Switch to branch feature");

    expect(alert).toHaveBeenCalledWith(
      "Uncommitted changes",
      expect.stringContaining("feature"),
      expect.any(Array),
    );
    expect(calls("git_branch_switch")).toEqual([]);

    await pressAlertButton(alert, "Switch");
    expect(calls("git_branch_switch")).toEqual([{ dir: DIR, name: "feature" }]);
  });

  it("adds a remote", async () => {
    const added: Remotes = {
      primary: "origin",
      remotes: [
        ...REMOTES.remotes,
        {
          name: "mirror",
          url: "https://example.com/mirror.git",
          primary: false,
          relation: "empty",
        },
      ],
    };
    install({ git_remote_add: () => added });
    const tree = await renderPanel();

    await press(tree, "Add remote");
    await type(tree, "New remote name", "mirror");
    await type(tree, "New remote url", "https://example.com/mirror.git");
    await press(tree, "Save remote");

    expect(calls("git_remote_add")).toEqual([
      { dir: DIR, name: "mirror", url: "https://example.com/mirror.git" },
    ]);
    expect(textOf(tree)).toContain("mirror");
  });

  it("renames a remote", async () => {
    install({
      git_remote_rename: () => ({
        primary: "origin",
        remotes: REMOTES.remotes.map((r) => (r.name === "backup" ? { ...r, name: "mirror" } : r)),
      }),
    });
    const tree = await renderPanel();

    await press(tree, "Rename backup");
    await type(tree, "Rename remote backup", "mirror");
    await press(tree, "Save remote name");

    expect(calls("git_remote_rename")).toEqual([{ dir: DIR, from: "backup", to: "mirror" }]);
    expect(textOf(tree)).toContain("mirror");
  });

  it("removes a remote after native confirmation", async () => {
    install({
      git_remote_remove: () => ({
        primary: "origin",
        remotes: REMOTES.remotes.filter((r) => r.name !== "backup"),
      }),
    });
    const alert = alertSpy();
    const tree = await renderPanel();

    await press(tree, "Remove backup");
    expect(calls("git_remote_remove")).toEqual([]);

    await pressAlertButton(alert, "Remove");
    expect(calls("git_remote_remove")).toEqual([{ dir: DIR, name: "backup" }]);
  });

  it("sets the primary remote", async () => {
    install({
      git_remote_set_primary: () => ({
        primary: "backup",
        remotes: REMOTES.remotes.map((r) => ({ ...r, primary: r.name === "backup" })),
      }),
    });
    const tree = await renderPanel();

    await press(tree, "Make backup the primary remote");

    expect(calls("git_remote_set_primary")).toEqual([{ dir: DIR, name: "backup" }]);
  });
});
