# design-tokens

Shared visual tokens (see `docs/adr/2026-12-14-tauri-desktop-native-android.md`):
the monochrome-neutral + single-blue-accent palette, radius, and font
stacks, extracted from `apps/desktop/src/theme.css`.

- `tokens.json` — canonical values as `oklch()` strings (dark + light).
  Native toolkits that cannot parse `oklch` (Android) convert at
  generation time; the JSON stays the single source.
- `generated/` outputs are produced by `make gen-tokens`
  (`scripts/gen-tokens.mjs`): CSS and Kotlin (`Tokens.kt` for Android).
  The runtime source for the desktop/web UI is
  `apps/desktop/src/theme.css` — keep `tokens.json` in sync with it in
  the same commit when either changes.
