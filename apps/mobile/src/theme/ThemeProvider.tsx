import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useColorScheme, View } from "react-native";

import { vars } from "nativewind";

import { DEFAULT_ACCENT_ID, type AccentId } from "./accents";
import { themeForScheme, themeVars, type ColorScheme, type Theme } from "./theme";

export interface ThemeContextValue {
  /** Resolved scheme — always "light" | "dark", never null. */
  scheme: ColorScheme;
  theme: Theme;
  isDark: boolean;
  /** Active accent id (matches the launcher icon colour on Android). */
  accent: AccentId;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * System light/dark for the whole app: reads `useColorScheme` synchronously
 * on the first render, so the resolved theme, the NativeWind CSS variables
 * and the root background colour all land in that same first frame — no
 * light flash before a dark UI paints. `schemeOverride` is the seam the
 * settings screen uses to force a scheme; `accent` is the persisted theme
 * colour chosen in the drawer.
 */
export function ThemeProvider({
  children,
  schemeOverride,
  accent = DEFAULT_ACCENT_ID,
}: {
  children: ReactNode;
  schemeOverride?: ColorScheme | null;
  accent?: AccentId;
}) {
  const systemScheme = useColorScheme();
  const scheme: ColorScheme =
    schemeOverride ?? (systemScheme === "dark" ? "dark" : "light");
  const value = useMemo<ThemeContextValue>(
    () => ({
      scheme,
      theme: themeForScheme(scheme, accent),
      isDark: scheme === "dark",
      accent,
    }),
    [scheme, accent],
  );

  return (
    <ThemeContext.Provider value={value}>
      <View
        style={[
          { flex: 1, backgroundColor: value.theme.background },
          vars(themeVars(scheme, accent)),
        ]}
      >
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
