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

test("app shell home renders inside the root providers", () => {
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
          <OverlayStackProvider>
            <Index />
          </OverlayStackProvider>
        </SafeAreaProvider>
      </ThemeProvider>,
    );
  });
  const text = collectStrings(tree.toJSON(), []).join(" ");
  expect(text).toContain("md");
  expect(text).toContain("No vault open yet");
  TestRenderer.act(() => {
    tree.unmount();
  });
});
