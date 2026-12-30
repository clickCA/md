/**
 * Font families the app loads at start (`useAppFonts`): Inter for UI text,
 * JetBrains Mono for code, paths and tabular numbers. `tailwind.config.js`
 * mirrors the same names as classes (`font-ui`, `font-ui-semibold`,
 * `font-code`, …) so screens style text declaratively.
 */
export const fontFamily = {
  sans: "Inter_400Regular",
  medium: "Inter_500Medium",
  semibold: "Inter_600SemiBold",
  bold: "Inter_700Bold",
  mono: "JetBrainsMono_400Regular",
  monoMedium: "JetBrainsMono_500Medium",
  monoBold: "JetBrainsMono_700Bold",
} as const;
