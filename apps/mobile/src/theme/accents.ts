import accentData from "./accents.json";
import type { ColorScheme } from "./tokens";

/**
 * Theme accent colours. `accents.json` is the single source of truth shared
 * with the Android icon build (plugins/iconArtwork.js): every accent lights up
 * buttons, links, tags and selections in the app AND recolours the launcher
 * icon's ribbon, pencil, blush ticks and underline doodle.
 */
export const ACCENT_IDS = [
  "orange",
  "amber",
  "rose",
  "violet",
  "blue",
  "teal",
  "emerald",
  "graphite",
] as const;

export type AccentId = (typeof ACCENT_IDS)[number];

export interface AccentIconColors {
  /** Highlight stroke: underline doodle, pen shine, paper tint interplay. */
  bright: string;
  /** Shaded side of the pencil barrel. */
  deep: string;
  /** Thin highlight line along the pencil. */
  line: string;
  /** Bottom stop of the note-sheet gradient. */
  paper: string;
  /** Sharpened wood and ferrule tint. */
  wood: string;
}

export interface AccentDefinition {
  id: AccentId;
  label: string;
  /** Accent on the light theme (buttons, links, selection text). */
  lightPrimary: string;
  /** Accent on the dark theme; also the launcher icon's main colour. */
  darkPrimary: string;
  icon: AccentIconColors;
}

export const ACCENTS: readonly AccentDefinition[] =
  accentData.accents as readonly AccentDefinition[];

export const DEFAULT_ACCENT_ID: AccentId = "orange";

export function isAccentId(value: unknown): value is AccentId {
  return typeof value === "string" && (ACCENT_IDS as readonly string[]).includes(value);
}

export function accentById(id: AccentId): AccentDefinition {
  return ACCENTS.find((entry) => entry.id === id) ?? ACCENTS[0];
}

/** Palette keys an accent overrides; the rest of the scheme stays as-is. */
export interface AccentThemeOverrides {
  primary: string;
  ring: string;
  "sidebar-primary": string;
  "sidebar-ring": string;
  "primary-soft": string;
  "primary-line": string;
  "primary-highlight": string;
}

/**
 * The accent-driven tokens for a scheme. Alpha suffixes match the base tokens
 * in tokens.ts (pre-mixed because opacity modifiers do not resolve against
 * CSS-variable colours on native).
 */
export function accentThemeOverrides(
  id: AccentId,
  scheme: ColorScheme,
): AccentThemeOverrides {
  const accent = accentById(id);
  const isDark = scheme === "dark";
  const primary = isDark ? accent.darkPrimary : accent.lightPrimary;
  const ring = `${primary}${isDark ? "8c" : "80"}`;
  return {
    primary,
    ring,
    "sidebar-primary": primary,
    "sidebar-ring": ring,
    "primary-soft": `${primary}${isDark ? "26" : "24"}`,
    "primary-line": `${primary}59`,
    "primary-highlight": `${primary}40`,
  };
}
