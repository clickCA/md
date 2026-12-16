import tailwindConfig from "../tailwind.config";
import { dark, light } from "../src/theme/tokens.generated";
import {
  darkTheme,
  lightTheme,
  resolveScheme,
  statusBarStyleForScheme,
  themeForScheme,
  themes,
  themeVars,
} from "../src/theme/theme";

const lightTokens: Record<string, string> = light;
const darkTokens: Record<string, string> = dark;

test("theme maps every @md/ui colour name onto the generated tokens", () => {
  const names = Object.keys(lightTheme).sort();
  expect(Object.keys(darkTheme).sort()).toEqual(names);
  // The names theme.css uses, including the ones placeholder screens use.
  expect(names).toEqual(
    expect.arrayContaining(["background", "foreground", "muted-foreground", "border", "primary"]),
  );
  // Syntax tokens are generated too, but are not NativeWind colours.
  expect(names).not.toContain("hl-kw");
  for (const name of names) {
    expect(lightTheme[name as keyof typeof lightTheme]).toBe(lightTokens[name]);
    expect(darkTheme[name as keyof typeof darkTheme]).toBe(darkTokens[name]);
  }
});

test("themeForScheme follows the scheme and defaults to light", () => {
  expect(themeForScheme("dark")).toBe(darkTheme);
  expect(themeForScheme("light")).toBe(lightTheme);
  expect(themeForScheme(null)).toBe(lightTheme);
  expect(themeForScheme(undefined)).toBe(lightTheme);
  expect(themes.dark).toBe(darkTheme);
  expect(themes.light).toBe(lightTheme);
});

test("resolveScheme pins a concrete scheme (no first-frame flash) and status bar follows it", () => {
  expect(resolveScheme("dark")).toBe("dark");
  expect(resolveScheme("light")).toBe("light");
  expect(resolveScheme(null)).toBe("light");
  expect(resolveScheme(undefined)).toBe("light");
  // Dark scheme → light status-bar icons; light scheme → dark icons.
  expect(statusBarStyleForScheme("dark")).toBe("light");
  expect(statusBarStyleForScheme("light")).toBe("dark");
  expect(statusBarStyleForScheme(null)).toBe("dark");
});

test("tailwind colours are CSS variables named after the theme colours", () => {
  const colors: Record<string, string> = tailwindConfig.theme.extend.colors;
  expect(Object.keys(colors).sort()).toEqual(Object.keys(lightTheme).sort());
  for (const [name, value] of Object.entries(colors)) {
    expect(value).toBe(`var(--color-${name})`);
  }
});

test("themeVars provides every colour as a --color-* variable", () => {
  const vars = themeVars("dark");
  expect(Object.keys(vars).sort()).toEqual(
    Object.keys(darkTheme)
      .map((name) => `--color-${name}`)
      .sort(),
  );
  expect(vars["--color-background"]).toBe(dark.background);
  expect(vars["--color-primary"]).toBe(dark.primary);
  expect(themeVars(null)["--color-background"]).toBe(light.background);
});
