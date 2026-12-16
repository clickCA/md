import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useColorScheme, View } from "react-native";

import { vars } from "nativewind";

import { themeForScheme, themeVars, type ColorScheme, type Theme } from "./theme";

export interface ThemeContextValue {
  /** Resolved scheme — always "light" | "dark", never null. */
  scheme: ColorScheme;
  theme: Theme;
  isDark: boolean;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * System light/dark for the whole app (#141): reads `useColorScheme`
 * synchronously on the first render, so the resolved theme, the
 * NativeWind CSS variables, and the root background colour all land in
 * that same first frame — no light flash before a dark UI paints
 * (edge-to-edge means the root surface is also what shows behind the
 * status bar). The OS scheme is the only input by default;
 * `schemeOverride` is the seam the settings screen (#154) and tests use
 * to force a scheme.
 */
export function ThemeProvider({
  children,
  schemeOverride,
}: {
  children: ReactNode;
  schemeOverride?: ColorScheme | null;
}) {
  const systemScheme = useColorScheme();
  const scheme: ColorScheme = schemeOverride ?? (systemScheme === "dark" ? "dark" : "light");
  const value = useMemo<ThemeContextValue>(
    () => ({ scheme, theme: themeForScheme(scheme), isDark: scheme === "dark" }),
    [scheme],
  );

  return (
    <ThemeContext.Provider value={value}>
      <View style={[{ flex: 1, backgroundColor: value.theme.background }, vars(themeVars(scheme))]}>
        {children}
      </View>
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) {
    throw new Error("useTheme must be used inside <ThemeProvider>");
  }
  return value;
}
