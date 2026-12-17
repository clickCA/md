# apps/

Only things that ship. Shared code lives outside this folder: the React UI in
`packages/ui/`, the DOM-free IPC contract in `packages/shared/`, the Rust
engine in `core/`, token contracts in `tools/contracts/`,
and generators in `tools/`. See `docs/adr/2026-12-14-repository-layout.md`.

| Folder     | Package      | Stack                                                      | Run                |
| ---------- | ------------ | ---------------------------------------------------------- | ------------------ |
| `desktop/` | `md-desktop` | Tauri 2 host for `@md/ui` (`src-tauri/` is the Rust shell) | `make desktop`     |
| `web/`     | `md-web`     | Browser/PWA host for `@md/ui` (OPFS backend + Worker)      | `make dev`         |
| `mobile/`  | `md-mobile`  | Expo / React Native (dev client; CNG — no committed native folders) | `make mobile-run`  |
| `landing/` | `md-landing` | Astro + Tailwind (static site)                             | `make dev-landing` |

Decisions: `docs/adr/2026-12-14-tauri-desktop-native-android.md` (desktop
half stands) and `docs/adr/2026-12-15-expo-mobile-tauri-desktop.md` (Android
half: `mobile/` replaces the deleted native Android shell).
iOS is deferred — when it comes it reuses the Expo host and the
`vault-ffi` JSON dispatcher, not a separate native shell; the old
iOS/macOS/Windows/Linux native shells were deleted in the 2026-12-14
restructure (git history has them).
