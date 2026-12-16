import TestRenderer from "react-test-renderer";
import type { ReactTestRendererJSON } from "react-test-renderer";
import { SafeAreaProvider } from "react-native-safe-area-context";

// The product shell (#141) mounts the native drawer; in Jest there are
// no gesture/reanimated/haptics natives, so stub them with inert
// stand-ins that keep the component tree renderable.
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

// #143: the home route now boots through the vault manager over the
// vault-ffi module and SecureStore — stub both with no vaults and no
// last vault, so first launch lands on the welcome screen.
jest.mock("../modules/vault-ffi/src/VaultFfiModule", () => ({
  __esModule: true,
  default: {
    invoke: jest.fn(async (command: string) => {
      switch (command) {
        case "vaults_home":
          return JSON.stringify("/data/files/vaults");
        case "vault_list":
          return "[]";
        case "vault_probe":
          return JSON.stringify({
            exists: false,
            isVault: false,
            remoteUrl: null,
            noteCount: null,
          });
        case "note_list":
        case "note_snapshot":
          return "[]";
        case "vault_status":
          return JSON.stringify({
            root: "/v",
            head: null,
            remoteMain: null,
            pending: false,
            syncExcluded: false,
            conflicts: [],
            lastRun: null,
          });
        case "git_state_cmd":
          return JSON.stringify({
            remoteUrl: null,
            branch: "main",
            head: null,
            remote: null,
            relation: "no-remote",
          });
        default:
          return "null";
      }
    }),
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
    getItemAsync: jest.fn(async (key: string) => data.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      data.delete(key);
    }),
  };
});

import Index from "../app/index";
import { OverlayStackProvider } from "../src/shell/OverlayStackProvider";
import { ThemeProvider } from "../src/theme/ThemeProvider";

type JsonNode = ReactTestRendererJSON | ReactTestRendererJSON[] | string | null;

function collectStrings(node: JsonNode, acc: string[]): string[] {
  if (typeof node === "string") {
    acc.push(node);
  } else if (Array.isArray(node)) {
    for (const child of node) {
      collectStrings(child, acc);
    }
  } else if (node !== null) {
    for (const child of node.children ?? []) {
      collectStrings(child, acc);
    }
  }
  return acc;
}

test("first launch boots the vault manager to the welcome screen (#143)", async () => {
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
  // Let the boot chain (vaults_home → vault_list → reopen probe) settle.
  await TestRenderer.act(async () => {});
  const text = collectStrings(tree.toJSON(), []).join(" ");
  expect(text).toContain("md");
  expect(text).toContain("Create new vault");
  expect(text).toContain("Clone from URL");
  TestRenderer.act(() => {
    tree.unmount();
  });
});
