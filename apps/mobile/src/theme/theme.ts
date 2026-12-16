import { dark, light } from "./tokens.generated";

/**
 * Hand-written mapping from the generated tokens onto the colour names
 * `@md/ui`'s `theme.css` exposes to Tailwind (`--color-*` in `@theme
 * inline`): `background`, `foreground`, `muted-foreground`, `border`,
 * `primary`, and so on. Keep this list in sync with `theme.css`; every
 * entry references a generated token, so renaming or removing a token in
 * `contracts/tokens.json` fails typecheck here first. The generated
 * syntax tokens (`hl-*`) are not colours in `theme.css`, so they stay
 * available from `tokens.generated` only.
 */
export const lightTheme = {
  background: light.background,
  panel: light.panel,
  card: light.card,
  "card-foreground": light["card-foreground"],
  popover: light.popover,
  "popover-foreground": light["popover-foreground"],
  foreground: light.foreground,
  muted: light.muted,
  "muted-foreground": light["muted-foreground"],
  primary: light.primary,
  "primary-foreground": light["primary-foreground"],
  secondary: light.secondary,
  "secondary-foreground": light["secondary-foreground"],
  accent: light.accent,
  "accent-foreground": light["accent-foreground"],
  heading: light.heading,
  added: light.added,
  modified: light.modified,
  destructive: light.destructive,
  "destructive-foreground": light["destructive-foreground"],
  border: light.border,
  input: light.input,
  ring: light.ring,
  sidebar: light.sidebar,
  "sidebar-foreground": light["sidebar-foreground"],
  "sidebar-primary": light["sidebar-primary"],
  "sidebar-primary-foreground": light["sidebar-primary-foreground"],
  "sidebar-accent": light["sidebar-accent"],
  "sidebar-accent-foreground": light["sidebar-accent-foreground"],
  "sidebar-border": light["sidebar-border"],
  "sidebar-ring": light["sidebar-ring"],
} as const;

export const darkTheme = {
  background: dark.background,
  panel: dark.panel,
  card: dark.card,
  "card-foreground": dark["card-foreground"],
  popover: dark.popover,
  "popover-foreground": dark["popover-foreground"],
  foreground: dark.foreground,
  muted: dark.muted,
  "muted-foreground": dark["muted-foreground"],
  primary: dark.primary,
  "primary-foreground": dark["primary-foreground"],
  secondary: dark.secondary,
  "secondary-foreground": dark["secondary-foreground"],
  accent: dark.accent,
  "accent-foreground": dark["accent-foreground"],
  heading: dark.heading,
  added: dark.added,
  modified: dark.modified,
  destructive: dark.destructive,
  "destructive-foreground": dark["destructive-foreground"],
  border: dark.border,
  input: dark.input,
  ring: dark.ring,
  sidebar: dark.sidebar,
  "sidebar-foreground": dark["sidebar-foreground"],
  "sidebar-primary": dark["sidebar-primary"],
  "sidebar-primary-foreground": dark["sidebar-primary-foreground"],
  "sidebar-accent": dark["sidebar-accent"],
  "sidebar-accent-foreground": dark["sidebar-accent-foreground"],
  "sidebar-border": dark["sidebar-border"],
  "sidebar-ring": dark["sidebar-ring"],
} as const;

export const themes = { light: lightTheme, dark: darkTheme } as const;

export type ColorScheme = keyof typeof themes;
export type Theme = (typeof themes)[ColorScheme];
export type ThemeColorName = keyof Theme;

/**
 * Resolve an unknown/null OS scheme to a concrete one. React Native's
 * `useColorScheme` can return null before the appearance settles;
 * callers (the theme provider) must still paint a definite scheme on
 * the first frame rather than flashing.
 */
export function resolveScheme(scheme: ColorScheme | null | undefined): ColorScheme {
  return scheme === "dark" ? "dark" : "light";
}

/** The active scheme's theme; an unknown/null scheme falls back to light. */
export function themeForScheme(scheme: ColorScheme | null | undefined): Theme {
  return resolveScheme(scheme) === "dark" ? darkTheme : lightTheme;
}

/**
 * `expo-status-bar` style for a scheme: light icons on the dark
 * background, dark icons on the light one, so the status bar stays
 * legible edge-to-edge in both schemes.
 */
export function statusBarStyleForScheme(scheme: ColorScheme | null | undefined): "light" | "dark" {
  return resolveScheme(scheme) === "dark" ? "light" : "dark";
}

/**
 * CSS variables for NativeWind's `vars()`: `--color-<name>` per theme
 * colour. Applied once at the root (see `app/_layout.tsx`), descendants'
 * classes such as `bg-background` resolve against the active scheme.
 */
export function themeVars(scheme: ColorScheme | null | undefined): Record<string, string> {
  const theme = themeForScheme(scheme);
  return Object.fromEntries(
    Object.entries(theme).map(([name, value]) => [`--color-${name}`, value]),
  );
}
