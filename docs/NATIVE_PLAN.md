# Native plan — SUPERSEDED 2026-12-14

This plan (fully native UI per platform: GTK4/WinUI3/SwiftUI/Compose)
was adopted 2026-12-12 and reversed 2026-12-14. The current decision
is `docs/adr/2026-12-14-tauri-desktop-native-android.md`:

- **Desktop:** Tauri 2 shell (`apps/desktop/src-tauri`, restored thin
  delegates over `apps/core/vault-client`) + the shared React UI — the
  same UI as the web PWA, so web and local desktop never diverge.
- **Android:** native Kotlin/Compose over `apps/core/vault-ffi` (UniFFI),
  unchanged flagship mobile path. Scope: capture/read/write/search/sync.
- **Web PWA + landing:** unchanged. Axum `server/` deleted (the
  Cloudflare Worker serves the PWA).
- **iOS:** deferred; removed from the tree, recoverable from git
  history. A future `md-ios` follows the Android pattern.

What carries over from this plan unchanged: `apps/core/vault-core` stays
UI-free and headlessly testable, Markdown files are the source of
truth, SQLite is a rebuildable index, REL-1…REL-12 gate every app,
and `docs/api.md` is the parity contract across the Tauri commands,
the web backend shim, and the Android FFI subset.

The original per-platform plan text remains in git history
(`archive/pre-tauri-restructure-2026-12-14` branch).
