# design-tokens

Shared visual tokens for every native app (see `docs/NATIVE_PLAN.md`):
the monochrome-neutral + single-blue-accent palette, radius, and font
stacks, extracted from `platforms/web/src/theme.css`.

- `tokens.json` — canonical values as `oklch()` strings (dark + light).
  Native toolkits that cannot parse `oklch` (Android, WinUI, GTK) convert
  at consumption time; the JSON stays the single source.
- `generated/` outputs are produced by `make gen-tokens`
  (`scripts/gen-tokens.mjs`): CSS, GTK, Swift, Kotlin, XAML. The runtime
  source for the web UI is `platforms/web/src/theme.css` — keep
  `tokens.json` in sync with it in the same commit when either changes.
