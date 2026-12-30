import { describe, expect, it } from "vitest";
import accentData from "./accents.json";
import {
  ACCENTS,
  ACCENT_IDS,
  DEFAULT_ACCENT_ID,
  accentById,
  accentThemeOverrides,
  isAccentId,
} from "./accents";
import { dark, light } from "./tokens";

const HEX = /^#[0-9a-f]{6}$/i;

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("theme accents", () => {
  it("covers every accent id once and matches the JSON default", () => {
    expect(accentData.default).toBe(DEFAULT_ACCENT_ID);
    expect(DEFAULT_ACCENT_ID).toBe("orange");
    expect(ACCENTS.map((accent) => accent.id)).toEqual([...ACCENT_IDS]);
    expect(new Set(ACCENTS.map((accent) => accent.label)).size).toBe(ACCENTS.length);
  });

  it("uses 6-digit hex colours everywhere", () => {
    for (const accent of ACCENTS) {
      expect(accent.lightPrimary).toMatch(HEX);
      expect(accent.darkPrimary).toMatch(HEX);
      for (const value of Object.values(accent.icon)) {
        expect(value).toMatch(HEX);
      }
    }
  });

  it("keeps accent text readable on both schemes and on the icon tile", () => {
    for (const accent of ACCENTS) {
      // Light accent is button text on #fcfcfc and link text on white.
      expect(contrast(accent.lightPrimary, light["primary-foreground"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(accent.lightPrimary, light.background)).toBeGreaterThanOrEqual(4.5);
      // Dark accent is button text on #121212 and link text on the dark canvas.
      expect(contrast(accent.darkPrimary, dark["primary-foreground"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(accent.darkPrimary, dark.background)).toBeGreaterThanOrEqual(4.5);
      // Launcher icon accent sits on the dark tile.
      expect(contrast(accent.darkPrimary, "#101010")).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("leaves the default accent identical to the base tokens", () => {
    for (const scheme of ["light", "dark"] as const) {
      const base = scheme === "light" ? light : dark;
      expect(accentThemeOverrides(DEFAULT_ACCENT_ID, scheme)).toEqual({
        primary: base.primary,
        ring: base.ring,
        "sidebar-primary": base["sidebar-primary"],
        "sidebar-ring": base["sidebar-ring"],
        "primary-soft": base["primary-soft"],
        "primary-line": base["primary-line"],
        "primary-highlight": base["primary-highlight"],
      });
    }
  });

  it("derives each accent's tokens with the base alpha suffixes", () => {
    for (const accent of ACCENTS) {
      const lightTokens = accentThemeOverrides(accent.id, "light");
      expect(lightTokens.primary).toBe(accent.lightPrimary);
      expect(lightTokens.ring).toBe(`${accent.lightPrimary}80`);
      expect(lightTokens["primary-soft"]).toBe(`${accent.lightPrimary}24`);
      expect(lightTokens["primary-line"]).toBe(`${accent.lightPrimary}59`);
      expect(lightTokens["primary-highlight"]).toBe(`${accent.lightPrimary}40`);
      expect(lightTokens["sidebar-primary"]).toBe(accent.lightPrimary);

      const darkTokens = accentThemeOverrides(accent.id, "dark");
      expect(darkTokens.primary).toBe(accent.darkPrimary);
      expect(darkTokens.ring).toBe(`${accent.darkPrimary}8c`);
      expect(darkTokens["primary-soft"]).toBe(`${accent.darkPrimary}26`);
      expect(darkTokens["sidebar-ring"]).toBe(`${accent.darkPrimary}8c`);
    }
  });

  it("validates accent ids and falls back to the first accent", () => {
    expect(isAccentId("violet")).toBe(true);
    expect(isAccentId("neon")).toBe(false);
    expect(isAccentId(null)).toBe(false);
    expect(accentById("rose").label).toBe("Rose");
    expect(accentById("neon" as never).id).toBe(ACCENTS[0].id);
  });
});
