# Desktop — Tauri host for `@md/ui`

The Windows/macOS/Linux app (`docs/adr/2026-12-14-tauri-desktop-native-android.md`).

| Path                            | What                                                                          |
| ------------------------------- | ----------------------------------------------------------------------------- |
| `src/main.tsx`                  | Thin entry: mounts `@md/ui`                                                   |
| `index.html` + `vite.config.ts` | Desktop frontend build (port 1420)                                            |
| `src-tauri/`                    | Thin Rust shell; commands delegate to `core/vault-client` ops (`docs/api.md`) |

The shared React UI lives in `packages/ui`; the browser host lives in
`apps/web`. Run: `make desktop` · `make desktop-build`.
