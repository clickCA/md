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

import TestRenderer from "react-test-renderer";
import { Pressable, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import VaultFfiModule from "../modules/vault-ffi/src/VaultFfiModule";
import {
  DEFAULT_PREFERENCES,
  INITIAL_SETTINGS_STATE,
  PREFERENCES_KEY,
  clampCodeSize,
  clampReaderSize,
  parsePreferences,
  settingsReducer,
  type PreferencesStoreLike,
} from "../src/settings/preferences";
import { PreferencesProvider, usePreferences } from "../src/settings/PreferencesProvider";
import { SettingsScreen } from "../src/settings/SettingsScreen";
import { ThemeProvider, useTheme } from "../src/theme/ThemeProvider";

const nativeInvoke = (
  VaultFfiModule as unknown as { invoke: jest.Mock<Promise<string>, [string, string]> }
).invoke;

function fakeStore(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  const store: PreferencesStoreLike & { data: Map<string, string> } = {
    data,
    getItemAsync: jest.fn(async (key: string) => data.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
  };
  return store;
}

function storedPreferences(store: { data: Map<string, string> }) {
  return JSON.parse(store.data.get(PREFERENCES_KEY) ?? "null") as unknown;
}

async function flush(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    // eslint-disable-next-line no-await-in-loop
    await TestRenderer.act(async () => {});
  }
}

async function render(
  element: ReturnType<typeof buildThemed>,
): Promise<TestRenderer.ReactTestRenderer> {
  let tree!: TestRenderer.ReactTestRenderer;
  await TestRenderer.act(async () => {
    tree = TestRenderer.create(element);
  });
  await flush();
  return tree;
}

function textOf(tree: TestRenderer.ReactTestRenderer): string {
  const collect = (node: unknown): string[] => {
    if (typeof node === "string") return [node];
    if (Array.isArray(node)) return node.flatMap(collect);
    if (node && typeof node === "object" && "children" in node) {
      return collect((node as { children: unknown }).children);
    }
    return [];
  };
  return collect(tree.toJSON()).join(" ");
}

async function press(tree: TestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const found = tree.root.findAllByProps({ accessibilityLabel: label });
  const target = found.find((node) => typeof node.props.onPress === "function");
  if (!target) throw new Error(`no pressable with label "${label}"`);
  await TestRenderer.act(async () => {
    target.props.onPress();
  });
  await flush(3);
}

function ThemeProbe() {
  const { preferences, setTheme } = usePreferences();
  const { scheme } = useTheme();
  return (
    <View>
      <Text>{`${preferences.theme}:${scheme}`}</Text>
      <Pressable accessibilityLabel="Pick dark" onPress={() => setTheme("dark")}>
        <Text>dark</Text>
      </Pressable>
      <Pressable accessibilityLabel="Pick light" onPress={() => setTheme("light")}>
        <Text>light</Text>
      </Pressable>
    </View>
  );
}

function ThemeBridge() {
  const { preferences } = usePreferences();
  return (
    <ThemeProvider schemeOverride={preferences.theme === "system" ? null : preferences.theme}>
      <ThemeProbe />
    </ThemeProvider>
  );
}

function buildThemed(store: PreferencesStoreLike) {
  return (
    <PreferencesProvider store={store}>
      <ThemeBridge />
    </PreferencesProvider>
  );
}

function SettingsBridge({ dir, onBack }: { dir: string; onBack(): void }) {
  const { preferences } = usePreferences();
  return (
    <ThemeProvider schemeOverride={preferences.theme === "system" ? null : preferences.theme}>
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 400, height: 800 },
          insets: { top: 0, right: 0, bottom: 0, left: 0 },
        }}
      >
        <SettingsScreen dir={dir} onBack={onBack} />
      </SafeAreaProvider>
    </ThemeProvider>
  );
}

function buildSettings(store: PreferencesStoreLike, dir: string, onBack = () => undefined) {
  return (
    <PreferencesProvider store={store}>
      <SettingsBridge dir={dir} onBack={onBack} />
    </PreferencesProvider>
  );
}

const STATUS = {
  root: "/vault",
  head: null,
  remoteMain: null,
  pending: false,
  syncExcluded: false,
};
const GIT_STATE = { remoteUrl: "https://example.com/notes.git", branch: "main", head: null };

type Handler = (args: Record<string, unknown>) => unknown;

function installRoute(handlers: Record<string, Handler> = {}) {
  const route: Record<string, Handler> = {
    vault_status: () => STATUS,
    git_state_cmd: () => GIT_STATE,
    vault_set_sync_excluded: (args) => ({ ...STATUS, syncExcluded: args.on === true }),
    ...handlers,
  };
  nativeInvoke.mockImplementation(async (command: string, argsJson: string) => {
    const handler = route[command];
    if (!handler) throw Object.assign(new Error(`unexpected ${command}`), { code: "internal" });
    return JSON.stringify(await handler(JSON.parse(argsJson) as Record<string, unknown>));
  });
}

function callsTo(command: string): Record<string, unknown>[] {
  return nativeInvoke.mock.calls
    .filter(([cmd]) => cmd === command)
    .map(([, argsJson]) => JSON.parse(argsJson) as Record<string, unknown>);
}

beforeEach(() => {
  nativeInvoke.mockReset();
  installRoute();
});

describe("settings reducer and persisted shape (#154)", () => {
  test("hydrates once, then edits merge without clobbering", () => {
    const hydrated = settingsReducer(INITIAL_SETTINGS_STATE, {
      type: "hydrate",
      preferences: { theme: "dark", reader: { size: 21, codeSize: 15 } },
    });
    expect(hydrated.hydrated).toBe(true);
    expect(hydrated.preferences.theme).toBe("dark");

    const themed = settingsReducer(hydrated, { type: "setTheme", theme: "light" });
    expect(themed.preferences.theme).toBe("light");
    expect(themed.preferences.reader.size).toBe(21);

    // A late hydrate (stale async read) must not undo a user edit.
    expect(
      settingsReducer(themed, {
        type: "hydrate",
        preferences: DEFAULT_PREFERENCES,
      }).preferences.theme,
    ).toBe("light");
  });

  test("an edit made before the stored values arrive wins per field", () => {
    const edited = settingsReducer(INITIAL_SETTINGS_STATE, { type: "setTheme", theme: "dark" });
    const hydrated = settingsReducer(edited, {
      type: "hydrate",
      preferences: { theme: "light", reader: { size: 24, codeSize: 16 } },
    });
    expect(hydrated.hydrated).toBe(true);
    // The quick theme tap survives; untouched typography comes from disk.
    expect(hydrated.preferences).toEqual({ theme: "dark", reader: { size: 24, codeSize: 16 } });
  });

  test("reader sizes are clamped to the typography scale limits", () => {
    const tooBig = settingsReducer(INITIAL_SETTINGS_STATE, { type: "setReaderSize", size: 200 });
    expect(tooBig.preferences.reader.size).toBe(30);
    const tooSmall = settingsReducer(tooBig, { type: "setReaderSize", size: -4 });
    expect(tooSmall.preferences.reader.size).toBe(12);
    const code = settingsReducer(tooSmall, { type: "setCodeSize", size: 99 });
    expect(code.preferences.reader.codeSize).toBe(24);
    expect(clampReaderSize(18)).toBe(18);
    expect(clampCodeSize(9)).toBe(10);
  });

  test("reset restores the default reader typography only", () => {
    const changed = settingsReducer(
      settingsReducer(INITIAL_SETTINGS_STATE, { type: "setTheme", theme: "dark" }),
      { type: "setReaderSize", size: 24 },
    );
    const reset = settingsReducer(changed, { type: "resetTypography" });
    expect(reset.preferences.reader).toEqual(DEFAULT_PREFERENCES.reader);
    expect(reset.preferences.theme).toBe("dark");
  });

  test("parse heals missing, invalid and out-of-range fields", () => {
    expect(parsePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(parsePreferences("not json")).toEqual(DEFAULT_PREFERENCES);
    expect(parsePreferences(JSON.stringify({ theme: "neon", reader: { size: "huge" } }))).toEqual(
      DEFAULT_PREFERENCES,
    );
    expect(
      parsePreferences(JSON.stringify({ theme: "light", reader: { size: 999, codeSize: 3 } })),
    ).toEqual({ theme: "light", reader: { size: 30, codeSize: 10 } });
  });
});

describe("preferences persistence (#154)", () => {
  test("stored preferences are read on mount and edits are written back", async () => {
    const store = fakeStore({
      [PREFERENCES_KEY]: JSON.stringify({ theme: "dark", reader: { size: 22, codeSize: 16 } }),
    });
    const tree = await render(buildThemed(store));

    expect(textOf(tree)).toContain("dark:dark");

    await press(tree, "Pick light");
    expect(textOf(tree)).toContain("light:light");
    expect(storedPreferences(store)).toMatchObject({
      theme: "light",
      reader: { size: 22, codeSize: 16 },
    });
    TestRenderer.act(() => tree.unmount());
  });

  test("an unreadable store falls back to defaults and never crashes", async () => {
    const store = fakeStore();
    store.getItemAsync = jest.fn(async () => {
      throw new Error("keystore unavailable");
    });
    const tree = await render(buildThemed(store));
    expect(textOf(tree)).toContain("system:");
    TestRenderer.act(() => tree.unmount());
  });
});

describe("settings screen (#154)", () => {
  test("vault section shows path and remote and toggles selective sync via IPC", async () => {
    const tree = await render(buildSettings(fakeStore(), "/vault"));

    const text = textOf(tree);
    expect(text).toContain("/vault");
    expect(text).toContain("https://example.com/notes.git");
    expect(text).toContain("Branch: main");
    expect(text).toContain("Excluded files stay out of sync");

    await press(tree, "Sync excluded files");

    expect(callsTo("vault_set_sync_excluded")).toEqual([{ dir: "/vault", on: true }]);
    expect(textOf(tree)).toContain("Syncing excluded files too");

    await press(tree, "Sync excluded files");
    expect(callsTo("vault_set_sync_excluded")).toEqual([
      { dir: "/vault", on: true },
      { dir: "/vault", on: false },
    ]);
    TestRenderer.act(() => tree.unmount());
  });

  test("an engine failure on the toggle surfaces inline and keeps the old state", async () => {
    installRoute({
      vault_set_sync_excluded: () => {
        throw Object.assign(new Error("vault is locked"), { code: "vault" });
      },
    });
    const tree = await render(buildSettings(fakeStore(), "/vault"));

    await press(tree, "Sync excluded files");
    expect(textOf(tree)).toContain("[vault] vault is locked");
    expect(textOf(tree)).toContain("Excluded files stay out of sync");
    TestRenderer.act(() => tree.unmount());
  });

  test("reader steppers update and persist typography immediately", async () => {
    const store = fakeStore();
    const tree = await render(buildSettings(store, "/vault"));

    await press(tree, "Increase text size");
    expect(textOf(tree)).toContain("18");
    expect(storedPreferences(store)).toMatchObject({ reader: { size: 18 } });

    await press(tree, "Increase code size");
    expect(storedPreferences(store)).toMatchObject({ reader: { size: 18, codeSize: 15 } });

    await press(tree, "Reset typography");
    expect(storedPreferences(store)).toMatchObject({ reader: { size: 17, codeSize: 14 } });
    TestRenderer.act(() => tree.unmount());
  });

  test("theme buttons apply the scheme immediately", async () => {
    const tree = await render(buildSettings(fakeStore(), "/vault"));
    expect(textOf(tree)).toContain("Resolved now: light");

    await press(tree, "Theme: Dark");
    expect(textOf(tree)).toContain("Resolved now: dark");
    TestRenderer.act(() => tree.unmount());
  });

  test("without a vault the vault section is a hint, not an error", async () => {
    const tree = await render(buildSettings(fakeStore(), ""));
    expect(textOf(tree)).toContain("Open a vault to edit its settings.");
    expect(callsTo("vault_status")).toEqual([]);
    TestRenderer.act(() => tree.unmount());
  });
});
