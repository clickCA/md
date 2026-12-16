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

jest.mock("expo-image", () => {
  const React = require("react") as typeof import("react");
  const { Image } = require("react-native") as typeof import("react-native");
  function ExpoImageMock(props: Record<string, unknown>) {
    return React.createElement(Image, props);
  }
  return { __esModule: true, Image: ExpoImageMock };
});

jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
}));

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
    Gesture: {
      Pan: () => chainable(),
      Pinch: () => chainable(),
      Tap: () => chainable(),
      Simultaneous: () => chainable(),
    },
    GestureDetector: ({ children }: { children: unknown }) => children,
  };
});

jest.mock("react-native-reanimated", () => {
  const React = require("react") as typeof import("react");
  const { View } = require("react-native") as typeof import("react-native");
  return {
    __esModule: true,
    default: { View },
    cancelAnimation: jest.fn(),
    runOnJS:
      (fn: (...args: unknown[]) => unknown) =>
      (...args: unknown[]) =>
        fn(...args),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    useSharedValue: (initial: unknown) => {
      const ref = React.useRef<{ value: unknown } | null>(null);
      if (ref.current === null) ref.current = { value: initial };
      return ref.current;
    },
    withSpring: (value: unknown) => value,
  };
});

import React from "react";
import TestRenderer from "react-test-renderer";
import { BackHandler, Image } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ImageViewer, type ImageViewerDeps } from "../src/image/ImageViewer";
import {
  imageExtension,
  insertImageFromPicker,
  markdownImageSnippet,
  type InsertImageDeps,
} from "../src/image/insertImage";
import { normalizeImagePath, resolveVaultImageUri } from "../src/image/imagePaths";
import {
  clampZoom,
  doubleTapTargetScale,
  shouldCloseOnSwipeEnd,
  zoomAroundFocal,
} from "../src/image/zoomMath";
import { OverlayStackProvider } from "../src/shell/OverlayStackProvider";
import { ThemeProvider } from "../src/theme/ThemeProvider";

async function flush(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await TestRenderer.act(async () => {});
  }
}

function collectText(node: unknown, acc: string[]): string[] {
  if (typeof node === "string") acc.push(node);
  else if (Array.isArray(node)) for (const child of node) collectText(child, acc);
  else if (node !== null && typeof node === "object") {
    const children = (node as { children?: unknown }).children;
    if (Array.isArray(children)) for (const child of children) collectText(child, acc);
  }
  return acc;
}

function textOf(tree: TestRenderer.ReactTestRenderer): string {
  return collectText(tree.toJSON(), []).join(" ");
}

describe("image path resolution", () => {
  it("resolves vault-relative paths via read_file_bytes data URLs", async () => {
    const readFileBytes = jest.fn(async () => "aGk=");
    const uri = await resolveVaultImageUri({ readFileBytes }, "/vault", "assets/p.png");
    expect(uri).toBe("data:image/png;base64,aGk=");
    expect(readFileBytes).toHaveBeenCalledWith("/vault", "assets/p.png");
  });

  it("decodes percent-encoding and normalizes ./, // and leading /", async () => {
    const readFileBytes = jest.fn(async () => "aGk=");
    const uri = await resolveVaultImageUri({ readFileBytes }, "/vault", "./assets//my%20pic.jpg");
    expect(uri).toBe("data:image/jpeg;base64,aGk=");
    expect(readFileBytes).toHaveBeenCalledWith("/vault", "assets/my pic.jpg");
    expect(normalizeImagePath("/assets/x.png")).toBe("assets/x.png");
    expect(normalizeImagePath("a/../b.webp")).toBe("b.webp");
  });

  it("passes external and data sources through without touching the vault", async () => {
    const readFileBytes = jest.fn(async () => "aGk=");
    await expect(
      resolveVaultImageUri({ readFileBytes }, "/vault", "https://example.com/x.png"),
    ).resolves.toBe("https://example.com/x.png");
    await expect(
      resolveVaultImageUri({ readFileBytes }, "/vault", "data:image/png;base64,zz"),
    ).resolves.toBe("data:image/png;base64,zz");
    expect(readFileBytes).not.toHaveBeenCalled();
  });

  it("rejects vault escapes and empty paths without calling read_file_bytes", async () => {
    const readFileBytes = jest.fn(async () => "aGk=");
    await expect(
      resolveVaultImageUri({ readFileBytes }, "/vault", "../escape.png"),
    ).rejects.toMatchObject({ code: "path-escape" });
    await expect(resolveVaultImageUri({ readFileBytes }, "/vault", "")).rejects.toMatchObject({
      code: "path-escape",
    });
    expect(normalizeImagePath("../../x.png")).toBeNull();
    expect(readFileBytes).not.toHaveBeenCalled();
  });

  it("propagates missing-file failures so callers can show a placeholder", async () => {
    const readFileBytes = jest.fn(async () => {
      throw { code: "io", message: "no such file" };
    });
    await expect(
      resolveVaultImageUri({ readFileBytes }, "/vault", "assets/missing.png"),
    ).rejects.toMatchObject({ code: "io" });
  });
});

describe("zoomMath", () => {
  it("clamps zoom to the supported range", () => {
    expect(clampZoom(0.01)).toBe(0.5);
    expect(clampZoom(100)).toBe(8);
    expect(clampZoom(2)).toBe(2);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  it("zoomAroundFocal keeps the image point under the focal point stationary", () => {
    const from = { scale: 1.5, translateX: 20, translateY: -30 };
    const focal = { x: 80, y: -45 };
    const to = zoomAroundFocal(from, 3, focal.x, focal.y);
    const pointX = (focal.x - from.translateX) / from.scale;
    const pointY = (focal.y - from.translateY) / from.scale;
    expect(to.scale).toBe(3);
    expect(to.translateX + pointX * to.scale).toBeCloseTo(focal.x);
    expect(to.translateY + pointY * to.scale).toBeCloseTo(focal.y);
  });

  it("double-tap toggles between fit and the zoomed scale", () => {
    expect(doubleTapTargetScale(1)).toBe(2.5);
    expect(doubleTapTargetScale(2.5)).toBe(1);
    expect(doubleTapTargetScale(1.1)).toBe(1);
  });

  it("swipe-to-close only fires at fit scale past distance or velocity", () => {
    expect(shouldCloseOnSwipeEnd(1, 121, 0)).toBe(true);
    expect(shouldCloseOnSwipeEnd(1, -200, 0)).toBe(true);
    expect(shouldCloseOnSwipeEnd(1, 0, 900)).toBe(true);
    expect(shouldCloseOnSwipeEnd(1, 10, 10)).toBe(false);
    expect(shouldCloseOnSwipeEnd(2, 300, 0)).toBe(false);
  });
});

describe("insertImageFromPicker", () => {
  function fakeDeps(overrides: Partial<InsertImageDeps> = {}): InsertImageDeps {
    return {
      pickPhoto: jest.fn(async () => ({
        base64: "QUJD",
        mimeType: "image/png",
        fileName: "Holiday Photo.png",
        uri: "file:///tmp/photo.png",
      })),
      saveImage: jest.fn(async () => "assets/paste-123.png"),
      resolveDir: jest.fn(async () => "/vault"),
      ...overrides,
    };
  }

  it("saves the picked photo via save_image and returns a Markdown snippet", async () => {
    const deps = fakeDeps();
    const inserted = await insertImageFromPicker(deps);
    expect(deps.saveImage).toHaveBeenCalledWith("/vault", "QUJD", "png");
    expect(inserted).toEqual({
      path: "assets/paste-123.png",
      markdown: "![Holiday Photo](<assets/paste-123.png>)",
      alt: "Holiday Photo",
    });
  });

  it("derives the extension from the file name, then mime type (jpeg -> jpg)", async () => {
    expect(imageExtension({ fileName: "a.PNG" })).toBe("png");
    expect(imageExtension({ mimeType: "image/jpeg" })).toBe("jpg");
    expect(imageExtension({ uri: "file:///x/y.webp?z=1" })).toBe("webp");
    expect(imageExtension({})).toBe("png");
    expect(markdownImageSnippet("assets/a b.png", "A [b]")).toBe("![A b](<assets/a b.png>)");
  });

  it("returns null without saving when the picker is cancelled", async () => {
    const deps = fakeDeps({ pickPhoto: jest.fn(async () => null) });
    await expect(insertImageFromPicker(deps)).resolves.toBeNull();
    expect(deps.saveImage).not.toHaveBeenCalled();
  });

  it("rejects a picked photo with no readable bytes", async () => {
    const deps = fakeDeps({
      pickPhoto: jest.fn(async () => ({ base64: null, fileName: "x.png" })),
    });
    await expect(insertImageFromPicker(deps)).rejects.toMatchObject({
      code: "invalid-input",
    });
    expect(deps.saveImage).not.toHaveBeenCalled();
  });

  it("prefers an explicit dir and alt over resolveDir and the file name", async () => {
    const deps = fakeDeps();
    const inserted = await insertImageFromPicker(deps, { dir: "/explicit", alt: "Shot" });
    expect(deps.resolveDir).not.toHaveBeenCalled();
    expect(deps.saveImage).toHaveBeenCalledWith("/explicit", "QUJD", "png");
    expect(inserted?.markdown).toBe("![Shot](<assets/paste-123.png>)");
  });
});

function viewerDeps(overrides: Partial<ImageViewerDeps> = {}): ImageViewerDeps {
  return {
    readFileBytes: jest.fn(async () => "aGk="),
    resolveDir: jest.fn(async () => "/vault"),
    ...overrides,
  };
}

function renderViewer(element: React.ReactElement): TestRenderer.ReactTestRenderer {
  let tree!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    tree = TestRenderer.create(
      <ThemeProvider schemeOverride="light">
        <SafeAreaProvider
          initialMetrics={{
            frame: { x: 0, y: 0, width: 400, height: 800 },
            insets: { top: 0, right: 0, bottom: 0, left: 0 },
          }}
        >
          <OverlayStackProvider>{element}</OverlayStackProvider>
        </SafeAreaProvider>
      </ThemeProvider>,
    );
  });
  return tree;
}

async function pressLabel(tree: TestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const target = tree.root
    .findAllByProps({ accessibilityLabel: label })
    .find((node) => typeof node.props.onPress === "function");
  if (!target) throw new Error(`no pressable with label "${label}"`);
  await TestRenderer.act(async () => {
    target.props.onPress();
  });
  await flush(3);
}

describe("ImageViewer", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("resolves a vault image to a data URL and shows its label", async () => {
    const deps = viewerDeps();
    const tree = renderViewer(
      <ImageViewer src="assets/my%20pic.png" dir="/vault" onClose={jest.fn()} deps={deps} />,
    );
    await flush();
    expect(deps.readFileBytes).toHaveBeenCalledWith("/vault", "assets/my pic.png");
    const images = tree.root.findAllByType(Image);
    expect(images.some((img) => img.props.source?.uri === "data:image/png;base64,aGk=")).toBe(true);
    expect(textOf(tree)).toContain("my pic.png");
    TestRenderer.act(() => tree.unmount());
  });

  it("passes external sources through without reading the vault", async () => {
    const deps = viewerDeps();
    const tree = renderViewer(
      <ImageViewer src="https://example.com/x.png" dir="" onClose={jest.fn()} deps={deps} />,
    );
    await flush();
    expect(deps.readFileBytes).not.toHaveBeenCalled();
    const images = tree.root.findAllByType(Image);
    expect(images.some((img) => img.props.source?.uri === "https://example.com/x.png")).toBe(true);
    TestRenderer.act(() => tree.unmount());
  });

  it("shows a placeholder when the image is missing", async () => {
    const deps = viewerDeps({
      readFileBytes: jest.fn(async () => {
        throw { code: "io", message: "no such file" };
      }),
    });
    const tree = renderViewer(
      <ImageViewer src="assets/missing.png" dir="/vault" onClose={jest.fn()} deps={deps} />,
    );
    await flush();
    expect(textOf(tree)).toContain("Could not load missing.png");
    expect(textOf(tree)).not.toContain("Loading image");
    TestRenderer.act(() => tree.unmount());
  });

  it("Back button closes the viewer", async () => {
    const onClose = jest.fn();
    const tree = renderViewer(
      <ImageViewer src="assets/p.png" dir="/vault" onClose={onClose} deps={viewerDeps()} />,
    );
    await flush();
    await pressLabel(tree, "Back");
    expect(onClose).toHaveBeenCalledTimes(1);
    TestRenderer.act(() => tree.unmount());
  });

  it("hardware back closes the viewer first via the overlay stack", async () => {
    let listener: (() => boolean) | null = null;
    jest.spyOn(BackHandler, "addEventListener").mockImplementation(((_event, cb) => {
      listener = cb as () => boolean;
      return { remove: jest.fn() };
    }) as typeof BackHandler.addEventListener);
    const onClose = jest.fn();
    const tree = renderViewer(
      <ImageViewer src="assets/p.png" dir="/vault" onClose={onClose} deps={viewerDeps()} />,
    );
    await flush();
    expect(listener).not.toBeNull();
    let consumed = false;
    TestRenderer.act(() => {
      consumed = listener!();
    });
    expect(consumed).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    TestRenderer.act(() => tree.unmount());
  });

  it("zoom buttons are present and pressable", async () => {
    const tree = renderViewer(
      <ImageViewer src="assets/p.png" dir="/vault" onClose={jest.fn()} deps={viewerDeps()} />,
    );
    await flush();
    await pressLabel(tree, "Zoom in");
    await pressLabel(tree, "Zoom out");
    await pressLabel(tree, "Reset zoom");
    expect(textOf(tree)).toContain("Pinch or double-tap to zoom");
    TestRenderer.act(() => tree.unmount());
  });
});
