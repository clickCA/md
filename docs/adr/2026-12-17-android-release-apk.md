# Android release APK alongside the debug APK

**Date:** 2026-12-17 · **Status:** Accepted (amends the "debug-APK policy"
point of `2026-12-15-expo-mobile-tauri-desktop.md`)

## Context

The Release workflow only shipped `md-android-arm64-native-debug.apk`, a
dev-client debug build: unminified, debug-signed, and dependent on a Metro
server for the JS bundle. That is the right artifact for development and
Maestro e2e, but it is a poor sideload: no R8 shrinking, debug overhead,
and the dev menu. A release variant was listed as future work in
`docs/RELEASING.md` because it needs an `assembleRelease` wiring change and
a signing decision.

## Decision

- The Android release job builds **both** variants: `make mobile-app`
  (debug, unchanged artifact name) and `make mobile-app-release`
  (`assembleRelease`, arm64 only, R8 minification from the Expo template's
  `android.enableMinifyInReleaseBuilds=true`).
- The release variant is uploaded as `md-android-arm64-release.apk`
  (`.apk`, not `-debug`).
- Signing comes from the environment, never the repo: when
  `ANDROID_KEYSTORE_FILE` (decoded from the `ANDROID_KEYSTORE_BASE64`
  secret) plus `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and
  `ANDROID_KEY_PASSWORD` are present, the generated Gradle project uses a
  `release` signing config. Otherwise the Expo/RN template default stands
  and the release APK is signed with the debug keystore, so it remains
  installable.
- Arm64-only packaging comes from `-PreactNativeArchitectures=arm64-v8a`
  (React Native/Hermes) and `-PmdAndroidAbis=arm64-v8a` (a `ndk.abiFilters`
  injected by the `withAndroidRelease` config plugin, which also filters
  the engine `.so` staged into jniLibs).

## Consequences

- Two APKs per release; the debug one keeps its name so existing links,
  e2e downloads and scripts keep working.
- The Mobile CI Android job builds both variants, roughly doubling its
  Gradle time; it is the gate for release-variant changes.
- R8 now sees the UniFFI bindings loaded through JNA, so the vault-ffi
  module ships `consumer-rules.pro` keeps for `uniffi.**` and
  `com.sun.jna.**`.
- Until the four keystore secrets are set, the release APK is minified and
  sideloadable but debug-signed. It must not be presented as a store build.
