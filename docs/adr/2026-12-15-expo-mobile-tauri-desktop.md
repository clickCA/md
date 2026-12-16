# Expo mobile + Tauri desktop (supersedes the Android half of 2026-12-14)

**Date:** 2026-12-15 · **Status:** Accepted (supersedes
`2026-12-14-tauri-desktop-native-android.md` in part — the Android
half; the desktop half stands) · **Plan:** `docs/NATIVE_PLAN.md`
(historical record, superseded)

## Context

- `2026-12-14-tauri-desktop-native-android.md` put Android on
  native Kotlin/Jetpack Compose over `core/vault-ffi` (UniFFI)
  and desktop on Tauri 2 over the shared React UI. The desktop
  half is unchanged and stands; the Android half is reversed
  here.
- The Compose app is a 418-line MVP (a single
  `apps/android/app/src/main/java/com/clickca/md/MainActivity.kt`
  with a plain text-field editor). Its scope is still
  capture/read/write/search/sync, with no parity path to the
  desktop feature set.
- The earlier Tauri WebView Android app was removed for UX
  reasons CSS could not fix — five pain points: drawer/back
  conflicts, scrolling lag, keyboard and typing, website look,
  and slow startup. `docs/adr/archive/2026-12-08-mobile-feel.md`
  polished WebView defaults and haptics inside that shell, but it
  cannot supply the native surfaces mobile needs (reliable background
  sync, a share-in target, Keystore-backed credentials — the
  reasons `2026-12-14` already gave for leaving the WebView).
- The React UI in `@md/ui` is DOM-only (CodeMirror, Tailwind,
  Base UI) and cannot run in React Native, so mobile needs its
  own UI rather than another WebView host for `@md/ui`.

## Decision

- **Android: Expo SDK 58 React Native app in `apps/mobile`**
  (`applicationId` `com.clickca.md`) with **no WebView in the
  shell**. Native screens own the drawer, system back, lists,
  keyboard and startup. Whether the editor is an isolated
  WebView-hosted CodeMirror or a native text input is decided
  by the editor spike and recorded under Spike outcomes below;
  either way it sits inside the native shell, behind an Editor
  interface.
- **Engine access goes through one JSON dispatcher in
  `core/vault-ffi`** speaking the same `docs/api.md` contract
  as the Tauri commands and the web backend — one dispatcher
  for Android now and iOS later, instead of a hand-mirrored
  typed surface per platform. This respects the layering in
  `2026-12-13-tdlib-vault-client-architecture.md`: the
  dispatcher routes only to `vault-client` ops /
  `VaultSession`, never to the filesystem or Git directly.
- **Desktop (Tauri), web PWA and landing page are unchanged.**
  `@md/ui` remains the desktop/web UI.
- **Platform priority:** P0 = Linux desktop, Android and
  Windows desktop. P1 = desktop + web follow-ups. iOS/macOS
  later and CI-only.
- **No EAS.** Builds stay on local Gradle and GitHub runners.
  The debug-APK policy and the release asset name
  `md-android-arm64-native-debug.apk` stay unchanged.
- **Layout:** `apps/mobile` replaces `apps/android`; DOM-free
  logic both UIs need moves to the new workspace package
  `packages/shared`. Per `2026-12-14-repository-layout.md`, a
  new top-level folder needs an ADR — this is it for both
  moves.

## Consequences

- A second UI to maintain for mobile; `@md/ui` stays the
  desktop/web UI and carries no React Native code.
- `packages/shared` becomes the home for DOM-free logic (the
  IPC contract, shared hooks) both UIs reuse; host-only code
  stays in its host.
- The Compose app in `apps/android` is deleted once the
  engine-bridge, native-integrations and shell-feel spikes
  pass; until then it remains the shipping Android shell.
- The WebView-polish and haptics half of
  `docs/adr/archive/2026-12-08-mobile-feel.md` is superseded for
  Android by the native shell, and with it the CDP-over-WebView e2e
  rationale of `docs/adr/archive/2026-12-07-android-e2e.md`: a
  native shell's views are visible to Maestro again.
- The JSON dispatcher becomes the cross-platform command
  contract alongside the Tauri commands and the web backend;
  the typed FFI surface it replaces is deleted as part of the
  track, not maintained in parallel.

## Spike outcomes

### Engine bridge

### Native integrations

### Shell feel

### Editor feel
