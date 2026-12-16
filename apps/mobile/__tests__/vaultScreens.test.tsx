/**
 * Vault-manager screen flows (#143) with a mocked vault-ffi IPC:
 * first launch → create → workspace, clone → auth prompt → stored
 * credentials → workspace with notes, wrong credentials re-prompt,
 * bad URL surfaces the typed error, kill/relaunch reopens the last
 * vault, and switching vaults from the list.
 */
import TestRenderer from "react-test-renderer";
import type { ReactTestRendererJSON } from "react-test-renderer";
import { SafeAreaProvider } from "react-native-safe-area-context";

jest.mock("react-native-gesture-handler", () => {
  const chainable = (): Record<string, unknown> =>
    new Proxy(
      {},
      {
        get: (_target, prop) => {
          if (prop === Symbol.toPrimitive) return undefined;
          return () => chainable();
        },
      },
    );
  return {
    Gesture: { Pan: () => chainable() },
    GestureDetector: ({ children }: { children: unknown }) => children,
  };
});

jest.mock("react-native-reanimated", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require("react-native") as typeof import("react-native");
  return {
    __esModule: true,
    default: { View },
    cancelAnimation: jest.fn(),
    interpolate: () => 0,
    runOnJS:
      (fn: (...args: unknown[]) => unknown) =>
      (...args: unknown[]) =>
        fn(...args),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    useSharedValue: (initial: unknown) => ({ value: initial }),
    withSpring: (value: unknown) => value,
  };
});

jest.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  impactAsync: jest.fn(async () => undefined),
}));

jest.mock("../modules/vault-ffi/src/VaultFfiModule", () => ({
  __esModule: true,
  default: {
    invoke: jest.fn(),
    sessionOpen: jest.fn(async (root: string) => root),
    sessionInvoke: jest.fn(async () => "null"),
    sessionClose: jest.fn(async () => undefined),
    defaultVaultDir: jest.fn(() => "/data/files/vaults/default"),
    sandboxDir: jest.fn(() => "/data/files"),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}));

jest.mock("expo-secure-store", () => {
  const data = new Map<string, string>();
  return {
    __dataForTests: data,
    getItemAsync: jest.fn(async (key: string) => data.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      data.delete(key);
    }),
  };
});

import * as SecureStore from "expo-secure-store";

import Index from "../app/index";
import VaultFfiModule from "../modules/vault-ffi/src/VaultFfiModule";
import { OverlayStackProvider } from "../src/shell/OverlayStackProvider";
import { ThemeProvider } from "../src/theme/ThemeProvider";

const nativeInvoke = (
  VaultFfiModule as unknown as { invoke: jest.Mock<Promise<string>, [string, string]> }
).invoke;
const secureData = (SecureStore as unknown as { __dataForTests: Map<string, string> })
  .__dataForTests;

const HOME = "/data/files/vaults";
const STATUS = {
  root: "/v",
  head: null,
  remoteMain: null,
  pending: false,
  syncExcluded: false,
  conflicts: [],
  lastRun: null,
};
const GIT_STATE = {
  remoteUrl: null,
  branch: "main",
  head: null,
  remote: null,
  relation: "no-remote",
};

type Handler = (args: Record<string, unknown>) => unknown;

function installRoute(handlers: Record<string, Handler>) {
  const defaults: Record<string, Handler> = {
    vaults_home: () => HOME,
    vault_list: () => [],
    vault_probe: () => ({ exists: true, isVault: true, remoteUrl: null, noteCount: 0 }),
    vault_make: () => STATUS,
    vault_clone: () => ({
      name: "notes",
      dir: `${HOME}/notes`,
      remoteUrl: "https://example.com/notes.git",
      noteCount: 0,
    }),
    note_list: () => [],
    note_snapshot: () => [],
    vault_status: () => STATUS,
    git_state_cmd: () => GIT_STATE,
  };
  const all = { ...defaults, ...handlers };
  nativeInvoke.mockImplementation(async (command: string, argsJson: string) => {
    const handler = all[command];
    if (!handler)
      throw Object.assign(new Error(`unexpected command ${command}`), { code: "internal" });
    return JSON.stringify(await handler(JSON.parse(argsJson) as Record<string, unknown>));
  });
}

function engineError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

async function flush(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    // eslint-disable-next-line no-await-in-loop
    await TestRenderer.act(async () => {});
  }
}

async function renderApp(): Promise<TestRenderer.ReactTestRenderer> {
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
            <Index />
          </OverlayStackProvider>
        </SafeAreaProvider>
      </ThemeProvider>,
    );
  });
  await flush();
  return tree;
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

async function press(tree: TestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const found = tree.root.findAllByProps({ accessibilityLabel: label });
  const target = found.find((n) => typeof n.props.onPress === "function");
  if (!target) throw new Error(`no pressable with label "${label}"`);
  await TestRenderer.act(async () => {
    target.props.onPress();
  });
  await flush();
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

function callsTo(command: string): Record<string, unknown>[] {
  return nativeInvoke.mock.calls
    .filter(([cmd]) => cmd === command)
    .map(([, argsJson]) => JSON.parse(argsJson) as Record<string, unknown>);
}

beforeEach(() => {
  secureData.clear();
  nativeInvoke.mockReset();
  installRoute({});
});

afterEach(() => {
  jest.clearAllMocks();
});

describe("vault manager screens (#143)", () => {
  test("first launch shows welcome; creating a vault lands in the workspace", async () => {
    const tree = await renderApp();
    expect(textOf(tree)).toContain("Create new vault");

    await press(tree, "Create new vault");
    expect(textOf(tree)).toContain("Add vault");
    await type(tree, "Vault name", "My Notes");
    await press(tree, "Create vault");

    expect(callsTo("vault_make")).toEqual([{ dir: `${HOME}/My-Notes`, remoteUrl: null }]);
    const text = textOf(tree);
    expect(text).toContain("My-Notes");
    expect(text).toContain("in this vault");
    expect(secureData.get("md.lastVault")).toBe(`${HOME}/My-Notes`);
    TestRenderer.act(() => tree.unmount());
  });

  test("clone with credentials: auth prompt → SecureStore → workspace with notes", async () => {
    let attempts = 0;
    installRoute({
      vault_clone: () => {
        attempts += 1;
        if (attempts === 1) throw engineError("auth", "authentication required");
        return {
          name: "owner-notes",
          dir: `${HOME}/owner-notes`,
          remoteUrl: "https://example.com/notes.git",
          noteCount: 2,
        };
      },
      note_list: () => ["a.md", "b.md"],
    });
    const tree = await renderApp();

    await press(tree, "Clone from URL");
    await type(tree, "Git URL", "https://example.com/notes.git");
    await press(tree, "Clone vault");

    // Auth failure opens the credentials prompt (not an error banner).
    expect(textOf(tree)).toContain("Sign in to clone");
    await type(tree, "Username", "octocat");
    await type(tree, "Password", "secret-token-123");
    await press(tree, "Sign in & clone");

    expect(secureData.get("md.sync.username")).toBe("octocat");
    expect(secureData.get("md.sync.password")).toBe("secret-token-123");
    const cloneCalls = callsTo("vault_clone");
    expect(cloneCalls).toHaveLength(2);
    expect(cloneCalls[0]).toEqual({
      home: HOME,
      url: "https://example.com/notes.git",
      name: null,
    });
    expect(cloneCalls[1]).toMatchObject({
      credentials: { username: "octocat", password: "secret-token-123" },
    });
    const text = textOf(tree);
    expect(text).toContain("a.md");
    expect(text).toContain("b.md");
    // The password never reaches rendered text (values live only in
    // the form state / SecureStore / per-call args).
    expect(text).not.toContain("secret-token-123");
    TestRenderer.act(() => tree.unmount());
  });

  test("wrong credentials re-open the prompt instead of failing silently", async () => {
    installRoute({
      vault_clone: () => {
        throw engineError("auth", "authentication required");
      },
    });
    const tree = await renderApp();
    await press(tree, "Clone from URL");
    await type(tree, "Git URL", "https://example.com/notes.git");
    await press(tree, "Clone vault");
    await type(tree, "Username", "octocat");
    await type(tree, "Password", "wrong");
    await press(tree, "Sign in & clone");

    expect(callsTo("vault_clone")).toHaveLength(2);
    expect(textOf(tree)).toContain("Sign in to clone");
    expect(textOf(tree)).toContain("Create new vault");
    TestRenderer.act(() => tree.unmount());
  });

  test("a bad URL surfaces the typed invalid-input error distinctly", async () => {
    installRoute({
      vault_clone: () => {
        throw engineError("invalid-input", "ssh remotes are not supported");
      },
    });
    const tree = await renderApp();
    await press(tree, "Clone from URL");
    await type(tree, "Git URL", "git@example.com:notes.git");
    await press(tree, "Clone vault");

    const text = textOf(tree);
    expect(text).toContain("[invalid-input] ssh remotes are not supported");
    expect(text).not.toContain("Sign in to clone");
    TestRenderer.act(() => tree.unmount());
  });

  test("kill and relaunch reopens the last vault", async () => {
    secureData.set("md.lastVault", `${HOME}/keep`);
    installRoute({
      note_list: () => ["keep.md"],
    });
    const tree = await renderApp();

    const text = textOf(tree);
    expect(text).not.toContain("Create new vault");
    expect(text).toContain("keep");
    expect(text).toContain("keep.md");
    expect(callsTo("vault_probe")).toEqual([{ dir: `${HOME}/keep` }]);
    TestRenderer.act(() => tree.unmount());
  });

  test("switching vaults from the list adopts and remembers the new one", async () => {
    secureData.set("md.lastVault", `${HOME}/alpha`);
    installRoute({
      vault_list: () => [
        { name: "alpha", dir: `${HOME}/alpha`, remoteUrl: null, noteCount: 1 },
        { name: "beta", dir: `${HOME}/beta`, remoteUrl: "https://example.com/b.git", noteCount: 4 },
      ],
      note_list: (args) => (args.dir === `${HOME}/beta` ? ["beta.md"] : ["alpha.md"]),
    });
    const tree = await renderApp();
    expect(textOf(tree)).toContain("alpha.md");

    await press(tree, "Switch vault");
    expect(textOf(tree)).toContain("beta");
    await press(tree, "Open vault beta");

    const text = textOf(tree);
    expect(text).toContain("beta.md");
    expect(secureData.get("md.lastVault")).toBe(`${HOME}/beta`);
    TestRenderer.act(() => tree.unmount());
  });
});
