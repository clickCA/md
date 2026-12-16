# Tauri desktop + native Android (supersedes fully-native-UI)

**Date:** 2026-12-14 · **Status:** Accepted (supersedes
`docs/adr/archive/2026-12-12-shared-rust-core-native-ui.md` — the
shared Rust core half stands; the fully-native-UI-per-platform half
is reversed; superseded
in part by `2026-12-15-expo-mobile-tauri-desktop.md` — the Android
half; the desktop half stands) ·
**Plan:** `docs/NATIVE_PLAN.md` (historical record, superseded)

## Context

The 2026-12-12 decision replaced Tauri with a fully native UI per OS
(GTK 4 Linux, WinUI 3 Windows, SwiftUI macOS/iOS, Compose Android).
Two days of evidence reversed the desktop half:

- The React UI (`apps/desktop/src`, ~18.5k LOC) has no native
  equivalent. Native desktop shells reached only slices: Windows was
  a 118-line list+textbox, Apple UI 218 lines, Linux GTK 843 lines —
  each still short of web parity, with the editor rewrite ×5 named as
  the long pole in `docs/NATIVE_PLAN.md`.
- Desktop users gain nothing from GTK vs WinUI vs WebView chrome;
  they gain CodeMirror, the command palette, and the coding-agent
  panel (which spawns desktop CLIs and cannot exist on mobile/web)
  exactly once, in the shared React UI.
- Mobile is the opposite: a Tauri WebView app feels wrong in ways CSS
  cannot fix — no reliable background sync execution (killed WebView
  vs `WorkManager`/`BGProcessingTask`), no share-in target
  (`ACTION_SEND` / share extension), IME/keyboard-accessory and
  back-gesture friction, credential storage in Keychain/Keystore, and
  App Review risk for WebView wrappers. For a git-syncing notes app
  these are core features, not polish.

## Decision

- **Desktop (Windows/macOS/Linux): Tauri 2.** `apps/desktop/src-tauri`
  is a thin shell: commands delegate to `core/vault-client` ops (the
  pre-alpha.13 shell, restored — it already delegated, so the restore
  needed no command rewrites). The frontend is the same React app as
  the web PWA; `--mode web` swaps the backend, desktop uses the real
  `@tauri-apps/api`. Web and local desktop stay identical by
  construction.
- **Android: native Kotlin/Jetpack Compose** over `core/vault-ffi`
  (UniFFI Kotlin bindings). This was already the flagship mobile path
  and is unchanged. Mobile scope is capture/read/write/search/sync —
  no agent panel, no history UI initially.
- **Web PWA: unchanged** (React UI + OPFS browser backend, Cloudflare
  Worker). **Landing page: unchanged** (Astro, `apps/landing`). The
  Axum `server/` static host is deleted — the Worker already serves
  the PWA; `md-server` was a duplicate static host.
- **iOS: deferred.** `platforms/ios` + `packages/apple-ui` removed
  from the tree (recoverable from git history / the
  `archive/pre-tauri-restructure-2026-12-14` branch). A future
  `md-ios` repo follows the Android pattern (SwiftUI over UniFFI)
  when signing/TestFlight is staffed.
- **Layout:** monorepo `apps/desktop`, `apps/android`, `apps/landing`,
  shared `core/` (future `md-core` extraction point), `packages/`
  (design tokens CSS+Kotlin, UniFFI Kotlin bindings). Extracting
  `md-desktop`/`md-android`/`md-ios` as separate repos later consumes
  `core/` as a git-pinned dependency; splitting now would duplicate
  the DTO contract across repos for no benefit.
- **Languages:** Rust + TypeScript + Kotlin. Removed: C#/WinUI,
  Swift/Xcode, GTK/C, Astro stays only for the landing page. The JSON
  C ABI/JNI shim (`core/vault-ffi/src/cabi.rs`, Windows P/Invoke +
  legacy Android JNI) is deleted — Android uses UniFFI types only.

## Consequences

- One desktop UI to maintain; every UI fix ships to web + all desktop
  OSes at once.
- Linux desktop now renders in system WebKitGTK (Tauri) instead of
  GTK 4: the known weakest WebView (older engine, occasional jank).
  Accepted tradeoff for single-codebase desktop; Windows WebView2 and
  macOS WKWebView are strong.
- Deleted from the tree (git history preserves all of it): native
  Windows/macOS/Linux shells, iOS + AppleUI package, `server/`,
  pacman packaging (`packaging/arch`), Apple/Windows/GNOME CI jobs,
  Swift/C bindings, GTK/Swift/XAML token outputs, `cabi.rs`.
- CI is now: `ci.yml` (frontend + Rust incl. Tauri deps + landing),
  `android-ci.yml` (FFI tests, Kotlin binding drift, APK),
  `release.yml` (Tauri matrix + APK + web tarball),
  `publish-distributions.yml` (landing only).
- `docs/api.md` remains the contract for all three adapters (Tauri
  commands, web shim backend, Android FFI subset).
