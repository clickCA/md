# iOS — Swift + SwiftUI, UniFFI/XCFramework engine

Native iOS app per `docs/NATIVE_PLAN.md` (VetCare architecture): SwiftUI
calling the shared `VaultFfiClient` package
(`packages/ffi-bindings/apple`, C ABI over `core/vault-ffi`; XCFramework
linking lands with signing). Xcode project is generated from
`project.yml` (XcodeGen) — macOS host + Xcode required.

| | |
| --- | --- |
| Build (macOS host) | `make apple-app` |
| Storage | App Sandbox container Documents |
| CI | `native-ci.yml` apple job (unsigned compile gate) |
| Status | 🔶 written; needs Apple Developer account for device/TestFlight |
