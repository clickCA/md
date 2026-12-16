import { Text, View } from "react-native";
import TestRenderer from "react-test-renderer";

import { darkTheme, lightTheme } from "../src/theme/theme";
import { ThemeProvider, useTheme } from "../src/theme/ThemeProvider";

function Consumer() {
  const { scheme, theme, isDark } = useTheme();
  return (
    <Text>
      {scheme}|{isDark ? "isDark" : "isLight"}|{theme.background}|{theme.foreground}
    </Text>
  );
}

function renderProvider(schemeOverride?: "light" | "dark" | null) {
  let tree!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    tree = TestRenderer.create(
      <ThemeProvider schemeOverride={schemeOverride}>
        <Consumer />
      </ThemeProvider>,
    );
  });
  return tree;
}

function renderedText(tree: TestRenderer.ReactTestRenderer): string {
  // Text children arrive as separate JSON strings; join the raw payload
  // and strip separators so assertions read as one string.
  return JSON.stringify(tree.toJSON()).replaceAll('","', "");
}

/* Theme provider (#141): the resolved scheme drives the context theme
 * and the root view's background in the same first render (no flash). */

test("dark override provides the dark theme and paints the root dark immediately", () => {
  const tree = renderProvider("dark");
  const text = renderedText(tree);
  expect(text).toContain(`dark|isDark|${darkTheme.background}|${darkTheme.foreground}`);

  // First View in the tree is the provider root: its inline style must
  // already carry the dark background on the very first render.
  const [rootView] = tree.root.findAllByType(View);
  const style = rootView.props.style as Array<Record<string, unknown>>;
  expect(style[0].backgroundColor).toBe(darkTheme.background);

  TestRenderer.act(() => {
    tree.unmount();
  });
});

test("light override provides the light theme", () => {
  const tree = renderProvider("light");
  expect(renderedText(tree)).toContain(
    `light|isLight|${lightTheme.background}|${lightTheme.foreground}`,
  );
  TestRenderer.act(() => {
    tree.unmount();
  });
});

test("useTheme throws outside a provider", () => {
  expect(() => {
    TestRenderer.act(() => {
      TestRenderer.create(<Consumer />);
    });
  }).toThrow(/ThemeProvider/);
});
