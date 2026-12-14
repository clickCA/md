# apps/

The three applications. Everything else in the repo either serves these
apps (`apps/core/`, `apps/generated/`) or documents them (`docs/`).

| Folder | Future repo | Stack | Run |
| --- | --- | --- | --- |
| `desktop/` | `md-desktop` | Tauri 2 + React (same UI also ships as the web PWA) | `make desktop` / `make dev` |
| `android/` | `md-android` | Kotlin + Jetpack Compose over UniFFI | `make android-run` |
| `landing/` | stays with desktop | Astro + Tailwind (static site) | `make dev-landing` |

Decision: `docs/adr/2026-12-14-tauri-desktop-native-android.md`.
iOS is deferred — a future `md-ios` follows the Android pattern
(SwiftUI over UniFFI); the old iOS/macOS/Windows/Linux native shells
were deleted in the 2026-12-14 restructure (git history has them).
