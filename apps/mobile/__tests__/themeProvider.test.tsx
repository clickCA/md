import { useEffect } from "react";
import TestRenderer from "react-test-renderer";
import { useColorScheme } from "react-native";

import { resolveScheme, statusBarStyleForScheme, themeForScheme } from "../src/theme/theme";
import { ThemeProvider, useTheme, type ThemeContextValue } from "../src/theme/ThemeProvider";

/* The Jest host's OS appearance is whatever the preset reports, so
 * this suite asserts the provider faithfully publishes that scheme:
 * the probe reads the same `useColorScheme` the provider reads and
 * the context must match the pure resolvers for it. The dark/light
 * branches themselves are covered deterministically in theme.test.ts
 * (resolveScheme/statusBarStyleForScheme/themeForScheme). */

test("ThemeProvider publishes the system scheme, its theme and status-bar style", () => {
  let captured: ThemeContextValue | null = null;
  let systemScheme: string | null = null;
  function Probe() {
    const value = useTheme();
    const scheme = useColorScheme();
    useEffect(() => {
      captured = value;
      systemScheme = scheme;
    });
    return null;
  }
  let tree!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    tree = TestRenderer.create(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
  });
  expect(captured).not.toBeNull();
  const value = captured as unknown as ThemeContextValue;
  const expected = resolveScheme(systemScheme);
  expect(value.scheme).toBe(expected);
  expect(value.theme).toBe(themeForScheme(expected));
  expect(value.statusBarStyle).toBe(statusBarStyleForScheme(expected));
  TestRenderer.act(() => tree.unmount());
});

test("useTheme throws outside the provider instead of silently defaulting", () => {
  function BareProbe() {
    useTheme();
    return null;
  }
  const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
  expect(() =>
    TestRenderer.act(() => {
      TestRenderer.create(<BareProbe />);
    }),
  ).toThrow(/ThemeProvider/);
  consoleError.mockRestore();
});
