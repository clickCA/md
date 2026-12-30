/** @type {import('tailwindcss').Config} */
// Colour names are the `--color-*` names the design system exposes. Values are
// CSS variables: src/theme/theme.ts provides them at runtime via NativeWind's
// vars() in the theme provider, so classes like bg-background resolve in both
// light and dark following the active scheme.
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
  "action",
  "action-foreground",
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
  "primary-soft",
  "primary-line",
  "primary-highlight",
  "destructive-soft",
  "destructive-line",
  "modified-soft",
  "modified-line",
  "added-soft",
  "added-line",
];

module.exports = {
  content: ["./App.tsx", "./src/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: Object.fromEntries(colorNames.map((name) => [name, `var(--color-${name})`])),
      // Same families src/theme/fonts.ts loads: Inter for UI (one entry per
      // weight file, since runtime-loaded fonts are keyed by exact name) and
      // JetBrains Mono for code. Sizes stay Tailwind's defaults, matching web.
      fontFamily: {
        ui: ["Inter_400Regular"],
        "ui-medium": ["Inter_500Medium"],
        "ui-semibold": ["Inter_600SemiBold"],
        "ui-bold": ["Inter_700Bold"],
        code: ["JetBrainsMono_400Regular"],
        "code-medium": ["JetBrainsMono_500Medium"],
        "code-bold": ["JetBrainsMono_700Bold"],
      },
      // Layout radii aligned with the groundwork shell: buttons and inputs
      // 8px (lg), panels and dialogs 12px (xl), small chips 6px (md),
      // brand marks and nav rows use rounded-[11px] / rounded-[9px].
      borderRadius: {
        sm: "4px",
        md: "6px",
        lg: "8px",
        xl: "12px",
        "2xl": "16px",
      },
    },
  },
  plugins: [],
};
