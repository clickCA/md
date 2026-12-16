# apps/

Only things that ship. Shared code lives outside this folder: the React UI in
`packages/ui/`, the Rust engine in `core/`, token contracts in `contracts/`,
and generators in `tools/`. See `docs/adr/2026-12-14-repository-layout.md`.

| Folder     | Package      | Stack                                                      | Run                |
| ---------- | ------------ | ---------------------------------------------------------- | ------------------ |
| `desktop/` | `md-desktop` | Tauri 2 host for `@md/ui` (`src-tauri/` is the Rust shell) | `make desktop`     |
| `web/`     | `md-web`     | Browser/PWA host for `@md/ui` (OPFS backend + Worker)      | `make dev`         |
| `android/` | —            | Kotlin + Jetpack Compose over UniFFI                       | `make android-run` |
| `mobile/`  | `md-mobile`  | Expo / React Native (dev client; CNG — no committed native folders) | `make mobile-run`  |
| `landing/` | `md-landing` | Astro + Tailwind (static site)                             | `make dev-landing` |

Decision: `docs/adr/2026-12-14-tauri-desktop-native-android.md`.
iOS is deferred — a future `md-ios` follows the Android pattern
(SwiftUI over UniFFI); the old iOS/macOS/Windows/Linux native shells
were deleted in the 2026-12-14 restructure (git history has them).
