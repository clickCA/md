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
    },
  },
  plugins: [],
};
