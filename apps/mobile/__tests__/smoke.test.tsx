import TestRenderer from "react-test-renderer";
import type { ReactTestRendererJSON } from "react-test-renderer";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

// The drawer fires a haptic tick on settle; Jest has no native
// haptics module, and the wrapper's contract is to swallow that.
jest.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  impactAsync: jest.fn(() => Promise.resolve()),
}));

// Reanimated's native worklets runtime does not exist under Jest,
// and the package's own mock pulls in the real entry (which throws
// without the runtime). Mock just the surface ShellDrawer uses:
// shared values as plain {value} objects, springs as their target,
// animated styles evaluated to plain style objects once per render.
jest.mock("react-native-reanimated", () => {
  const React = require("react") as typeof import("react");
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  function AnimatedView(props: React.ComponentProps<typeof View>) {
    return React.createElement(View, props);
  }
  const Animated = Object.assign(AnimatedView, {
    View: AnimatedView,
    // gesture-handler wraps its detector child at module load.
    createAnimatedComponent: (component: unknown) => component,
  });
  return {
    __esModule: true,
    default: Animated,
    createAnimatedComponent: (component: unknown) => component,
    cancelAnimation: jest.fn(),
    interpolate: (_value: number, _input: number[], output: number[]) => output[0] ?? 0,
    runOnJS:
      (fn: (...args: never[]) => unknown) =>
      (...args: never[]) =>
        fn(...args),
    useAnimatedStyle: (updater: () => Record<string, unknown>) => {
      try {
        return updater();
      } catch {
        return {};
      }
    },
    useSharedValue: (initial: number) => ({ value: initial }),
    withSpring: (target: number) => target,
    // gesture-handler's detector hooks ride on these; identity/no-op
    // suffices to render the tree (no gesture fires under Jest).
    useEvent: (handler: (...args: never[]) => unknown) => handler,
    useDerivedValue: (updater: () => unknown) => {
      try {
        return { value: updater() };
      } catch {
        return { value: undefined };
      }
    },
    useAnimatedProps: (updater: () => Record<string, unknown>) => {
      try {
        return updater();
      } catch {
        return {};
      }
    },
    useAnimatedRef: () => ({ current: null }),
    withTiming: (target: number) => target,
    withDecay: (config: { velocity?: number }) => config.velocity ?? 0,
    withRepeat: (value: unknown) => value,
    withSequence: (...values: unknown[]) => values[values.length - 1],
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

test("product shell renders at /, with drawer placeholder and dev-screen links", () => {
  let tree!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    tree = TestRenderer.create(
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider
          initialMetrics={{
            frame: { x: 0, y: 0, width: 390, height: 844 },
            insets: { top: 47, left: 0, right: 0, bottom: 34 },
          }}
        >
          <ThemeProvider>
            <OverlayStackProvider>
              <Index />
            </OverlayStackProvider>
          </ThemeProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>,
    );
  });
  const text = collectStrings(tree.toJSON(), []).join(" ");
  expect(text).toContain("md");
  expect(text).toContain("Your vault lands here");
  // Drawer content placeholder (#144 replaces it) + reachable dev spikes.
  expect(text).toContain("File tree placeholder");
  expect(text).toContain("Engine bridge spike (#126)");
  expect(text).toContain("Shell-feel spike (#129)");
  TestRenderer.act(() => {
    tree.unmount();
  });
});
