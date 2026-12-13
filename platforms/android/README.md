# Android — Kotlin + Jetpack Compose, JNI engine

Native Android app per `docs/NATIVE_PLAN.md` (VetCare architecture):
Compose (Material 3) UI calling `core/vault-ffi` through its JNI bridge
(`Java_com_clickca_md_VaultFfi_nativeCall`, `libvault_ffi.so` staged into
`jniLibs/arm64-v8a` by `make android-ffi-lib`; UniFFI-generated Kotlin
bindings are the planned replacement for the hand-written JNI facade in
`VaultFfi.kt`).

| | |
| --- | --- |
| Build | `make android-app` (JDK 17 + Android SDK/NDK) |
| Storage | App sandbox `filesDir/vaults/default` (no raw-path picker) |
| Status | ✅ debug APK builds locally; release signing is a gated CI step |
