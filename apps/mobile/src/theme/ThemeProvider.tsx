import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useColorScheme, View } from "react-native";

import { vars } from "nativewind";

import {
  resolveScheme,
  statusBarStyleForScheme,
  themeForScheme,
  themeVars,
  type ColorScheme,
  type Theme,
} from "./theme";

export interface ThemeContextValue {
  /** Resolved scheme — never null; unknown systems fall back to light. */
  scheme: ColorScheme;
  /** Generated-token colours for the scheme (see `./theme`). */
  theme: Theme;
  /** `expo-status-bar` style that stays legible on the scheme's background. */
  statusBarStyle: "light" | "dark";
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * System light/dark for the whole app. `useColorScheme` resolves
 * synchronously from the OS appearance at first render, and the
 * provider paints the active `--color-*` variables (and the matching
 * background) on its root view before any child mounts — so the first
 * frame is already in the system scheme, with no light flash on a
 * dark-mode launch. Mounted once in `app/_layout.tsx`.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const scheme = resolveScheme(useColorScheme());
  const value = useMemo<ThemeContextValue>(
    () => ({
      scheme,
      theme: themeForScheme(scheme),
      statusBarStyle: statusBarStyleForScheme(scheme),
    }),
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

/** Active theme context; throws outside `<ThemeProvider>` so mis-wiring is loud. */
export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within <ThemeProvider> (mounted in app/_layout.tsx)");
  }
  return context;
}
