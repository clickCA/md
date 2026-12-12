# design-tokens

Shared visual tokens for every native app (see `docs/NATIVE_PLAN.md`):
the monochrome-neutral + single-blue-accent palette, radius, and font
stacks, extracted from `legacy/tauri-app/src/theme.css`.

- `tokens.json` — canonical values as `oklch()` strings (dark + light).
  Native toolkits that cannot parse `oklch` (Android, WinUI, GTK) convert
  at consumption time; the JSON stays the single source.
- Until the Phase 1 folder move, `legacy/tauri-app/src/theme.css` remains the
  runtime source for the web/legacy UI — keep the two in sync in the same
  commit when either changes.
