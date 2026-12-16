/** @type {import('tailwindcss').Config} */
// Colour names are exactly the `--color-*` names `@md/ui`'s theme.css
// exposes. Values are CSS variables: the hand-written theme in
// src/theme/theme.ts (sourced from the generated tokens) provides them at
// runtime via NativeWind's vars() in app/_layout.tsx, so classes like
// bg-background resolve in both light and dark following the system scheme.
const colorNames = [
  "background",
  "panel",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "foreground",
  "muted",
  "muted-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "accent",
  "accent-foreground",
  "heading",
  "added",
  "modified",
  "destructive",
  "destructive-foreground",
  "border",
  "input",
  "ring",
  "sidebar",
  "sidebar-foreground",
  "sidebar-primary",
  "sidebar-primary-foreground",
  "sidebar-accent",
  "sidebar-accent-foreground",
  "sidebar-border",
  "sidebar-ring",
];

module.exports = {
  content: ["./app/**/*.{js,jsx,ts,tsx}", "./src/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: Object.fromEntries(colorNames.map((name) => [name, `var(--color-${name})`])),
      // Same families `src/theme/fonts.ts` loads: Inter for UI (one entry per
      // weight file, since runtime-loaded fonts are keyed by exact name) and
      // JetBrains Mono for code. Sizes stay Tailwind's defaults, matching web.
      fontFamily: {
        ui: ["Inter_400Regular"],
        "ui-medium": ["Inter_500Medium"],
        "ui-semibold": ["Inter_600SemiBold"],
        "ui-bold": ["Inter_700Bold"],
        code: ["JetBrainsMono_400Regular"],
        "code-medium": ["JetBrainsMono_500Medium"],
      },
      // `@md/ui` derives its radii from --radius (0.375rem) in theme.css:
      // sm 3.6px, md 4.8px, lg 6px, xl 8.4px. NativeWind's stock scale is
      // looser (md 6px, lg 8px), so mirror the design system exactly.
      borderRadius: {
        sm: "3.6px",
        md: "4.8px",
        lg: "6px",
        xl: "8.4px",
      },
    },
  },
  plugins: [],
};
