# iOS — Swift + SwiftUI, UniFFI/XCFramework engine

Native iOS app per `docs/NATIVE_PLAN.md` (VetCare architecture): SwiftUI
calling the shared `VaultFfiClient` package
(`packages/ffi-bindings/swift`, C ABI over `core/vault-ffi`; XCFramework
linking lands with signing). Xcode project is generated from
`project.yml` (XcodeGen) — macOS host + Xcode required.

| | |
| --- | --- |
| Build (macOS host) | `make apple-app` |
| Storage | App Sandbox container Documents |
| Release artifact | `md-ios-native.zip` on the GitHub release — **Simulator build** (run via Xcode Simulator on a Mac); device/TestFlight awaits Apple signing |
| CI | `native-ci.yml` apple job (unsigned compile gate) |
| Status | 🔶 written; needs Apple Developer account for device/TestFlight |
