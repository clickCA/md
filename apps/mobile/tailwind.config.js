/** @type {import('tailwindcss').Config} */
// Hex values converted from the dark theme in contracts/tokens.json
// (oklch -> sRGB); React Native styles take hex, not oklch.
module.exports = {
  content: ["./app/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        background: "#101010",
        panel: "#191919",
        card: "#161616",
        foreground: "#dbdbdb",
        heading: "#ebebeb",
        muted: "#262626",
        "muted-foreground": "#838383",
        primary: "#63b3ff",
        "primary-foreground": "#121212",
        border: "#292929",
      },
    },
  },
  plugins: [],
};
