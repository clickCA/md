import { accentThemeOverrides, DEFAULT_ACCENT_ID, type AccentId } from "./accents";
import { dark, light, type ColorScheme } from "./tokens";

export type { ColorScheme };

// Values are widened to string: an accent overrides some of the base palette
// with its own colours, so the runtime theme is not limited to the literals in
// tokens.ts.
type Palette = { [K in keyof typeof light]: string };

// The dark palette carries the same keys; cast once so both schemes share a type.
const darkPalette = dark as unknown as Palette;

export const themes: Record<ColorScheme, Palette> = { light, dark: darkPalette };

export type Theme = Palette;
export type ThemeColorName = keyof Theme;

/**
 * The active scheme's theme; an unknown/null scheme falls back to light.
 * `accent` swaps the primary/ring/soft tokens for the chosen theme colour;
 * the default accent returns the base palette untouched.
 */
export function themeForScheme(
  scheme: ColorScheme | null | undefined,
  accent: AccentId = DEFAULT_ACCENT_ID,
): Theme {
  const resolved: ColorScheme = scheme === "dark" ? "dark" : "light";
  const base = themes[resolved];
  if (accent === DEFAULT_ACCENT_ID) return base;
  return { ...base, ...accentThemeOverrides(accent, resolved) };
}

/**
 * CSS variables for NativeWind's `vars()`: `--color-<name>` per theme
 * colour. Applied once at the root, so descendants' classes such as
 * `bg-background` resolve against the active scheme and accent.
 */
export function themeVars(
  scheme: ColorScheme | null | undefined,
  accent: AccentId = DEFAULT_ACCENT_ID,
): Record<string, string> {
  const theme = themeForScheme(scheme, accent);
  return Object.fromEntries(
    Object.entries(theme).map(([name, value]) => [`--color-${name}`, value]),
  );
}
