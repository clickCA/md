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

jest.mock("expo-share-intent", () => ({
  useShareIntentContext: jest.fn(),
}));

jest.mock("expo-router", () => ({
  useRouter: jest.fn(),
}));

jest.mock("expo-image", () => {
  const React = require("react") as typeof import("react");
  const { Image } = require("react-native") as typeof import("react-native");
  function ExpoImageMock(props: Record<string, unknown>) {
    return React.createElement(Image, props);
  }
  return { __esModule: true, Image: ExpoImageMock };
});

import React from "react";
import TestRenderer from "react-test-renderer";
import type { ReactTestRendererJSON } from "react-test-renderer";
import { useRouter } from "expo-router";
import { useShareIntentContext } from "expo-share-intent";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ShareScreen, type ShareScreenDeps } from "../app/share";
import {
  clearPendingShare,
  pendingShare,
  stagePendingShare,
  toShareDraft,
} from "../src/lib/shareCapture";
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

async function flush(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await TestRenderer.act(async () => {});
  }
}

async function press(tree: TestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const found = tree.root.findAllByProps({ accessibilityLabel: label });
  const target = found.find((node) => typeof node.props.onPress === "function");
  if (!target) throw new Error(`no pressable with label "${label}"`);
  await TestRenderer.act(async () => {
    target.props.onPress();
  });
  await flush(4);
}

function inputValue(tree: TestRenderer.ReactTestRenderer, label: string): string {
  const found = tree.root.findAllByProps({ accessibilityLabel: label });
  const target = found.find((node) => typeof node.props.onChangeText === "function");
  if (!target) throw new Error(`no input with label "${label}"`);
  return String(target.props.value ?? "");
}

function unmount(tree: TestRenderer.ReactTestRenderer): void {
  TestRenderer.act(() => {
    tree.unmount();
  });
}

function makeDeps(overrides: Partial<ShareScreenDeps> = {}): ShareScreenDeps {
  return {
    save: jest.fn(async () => ({ path: "inbox/saved.md", images: [] })),
    resolveVault: jest.fn(async () => "/vault"),
    listNotes: jest.fn(async () => ["inbox/a.md", "notes/b.md"]),
    ...overrides,
  };
}

async function render(deps: ShareScreenDeps): Promise<TestRenderer.ReactTestRenderer> {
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
          <ShareScreen deps={deps} />
        </SafeAreaProvider>
      </ThemeProvider>,
    );
  });
  await flush();
  return tree;
}

const resetShareIntent = jest.fn();
const router = {
  canGoBack: jest.fn(() => true),
  back: jest.fn(),
  replace: jest.fn(),
  push: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  router.canGoBack.mockReturnValue(true);
  (useShareIntentContext as jest.Mock).mockReturnValue({ resetShareIntent, error: null });
  (useRouter as jest.Mock).mockReturnValue(router);
  clearPendingShare();
});

afterEach(() => clearPendingShare());

describe("ShareScreen", () => {
  it("shows a pending share staged before mount (cold start)", async () => {
    stagePendingShare(toShareDraft({ text: "hello world" })!);
    const tree = await render(makeDeps());

    expect(textOf(tree)).toContain("hello world");
    expect(inputValue(tree, "Note name")).toMatch(/^share-\d{8}-\d{6}-hello-world$/);
    expect(inputValue(tree, "Folder path")).toBe("inbox");
    unmount(tree);
  });

  it("picks a folder from the vault tree and saves the draft there", async () => {
    stagePendingShare(toShareDraft({ text: "hello world" })!);
    const deps = makeDeps();
    const tree = await render(deps);

    await press(tree, "Folder notes");
    expect(inputValue(tree, "Folder path")).toBe("notes");
    await press(tree, "Save");

    expect(deps.save).toHaveBeenCalledWith(expect.objectContaining({ text: "hello world" }), {
      dir: "/vault",
      folder: "notes",
      name: expect.stringMatching(/^share-\d{8}-\d{6}-hello-world$/),
    });
    expect(textOf(tree)).toContain("inbox/saved.md");
    expect(resetShareIntent).toHaveBeenCalled();
    expect(pendingShare()).toBeNull();
    unmount(tree);
  });

  it("keeps the draft and shows the engine error when saving fails", async () => {
    stagePendingShare(toShareDraft({ text: "hello world" })!);
    const deps = makeDeps({
      save: jest.fn(async () => {
        throw { code: "vault", message: "no vault open" };
      }),
    });
    const tree = await render(deps);

    await press(tree, "Save");

    expect(textOf(tree)).toContain("[vault] no vault open");
    expect(pendingShare()).not.toBeNull();
    expect(resetShareIntent).not.toHaveBeenCalled();
    unmount(tree);
  });

  it("cancels: resets the intent, clears the pending draft and goes back", async () => {
    stagePendingShare(toShareDraft({ text: "hello world" })!);
    const tree = await render(makeDeps());

    await press(tree, "Cancel");

    expect(resetShareIntent).toHaveBeenCalled();
    expect(pendingShare()).toBeNull();
    expect(router.back).toHaveBeenCalled();
    unmount(tree);
  });

  it("renders an empty state without a staged share", async () => {
    const tree = await render(makeDeps());
    expect(textOf(tree)).toContain("Nothing shared");
    unmount(tree);
  });
});
