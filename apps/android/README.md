# Android — Kotlin + Jetpack Compose, UniFFI engine

The native mobile app (decision: `docs/adr/2026-12-14-tauri-desktop-native-android.md`).
Compose (Material 3) UI calling the Rust core through UniFFI-generated
Kotlin bindings (`apps/mobile/generated/kotlin-bindings/`, moved there for
the Expo module in #126): `VaultSession` for the
live workspace plus stateless free ops. `libvault_ffi.so` (arm64) is
staged into `jniLibs/arm64-v8a` by `make android-ffi-lib`; JNA loads it
for the bindings.

| | |
| --- | --- |
| Build | `make android-app` (JDK 17 + Android SDK/NDK; see `docs/RUNNING.md` §0/§4) |
| Run | `make android-emulator` then `make android-run` (or attach a device) |
| Storage | App sandbox `filesDir/vaults/default` (no raw-path picker) |
| Scope | Capture/read/write/search/sync + styled preview from shared `md-syntax` spans. No agent panel/history UI (desktop-only surfaces) |
| Status | ✅ debug APK builds locally + in CI (`android-ci.yml`); signed release is future work |

The editor is a guarded-save plain text field with base-content
tracking (`stale` = changed on disk → reload). A native-feeling
editor surface is the known mobile polish backlog item.
