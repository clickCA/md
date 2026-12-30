import { dark, light, type ColorScheme } from "./tokens";

export type { ColorScheme };

type Palette = typeof light;

// The dark palette carries the same keys; cast once so both schemes share a type.
const darkPalette = dark as unknown as Palette;

export const themes: Record<ColorScheme, Palette> = { light, dark: darkPalette };

export type Theme = Palette;
export type ThemeColorName = keyof Theme;

/** The active scheme's theme; an unknown/null scheme falls back to light. */
export function themeForScheme(scheme: ColorScheme | null | undefined): Theme {
  return scheme === "dark" ? themes.dark : themes.light;
}

/**
 * CSS variables for NativeWind's `vars()`: `--color-<name>` per theme
 * colour. Applied once at the root, so descendants' classes such as
 * `bg-background` resolve against the active scheme.
 */
export function themeVars(scheme: ColorScheme | null | undefined): Record<string, string> {
  const theme = themeForScheme(scheme);
  return Object.fromEntries(
    Object.entries(theme).map(([name, value]) => [`--color-${name}`, value]),
  );
}
