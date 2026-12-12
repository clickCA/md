# macOS — Swift + SwiftUI/AppKit, UniFFI/XCFramework engine

Native macOS app per `docs/NATIVE_PLAN.md` (VetCare architecture): SwiftUI
multiwindow shell sharing the `VaultFfiClient` package with iOS
(`packages/ffi-bindings/apple`). Xcode project generated from
`project.yml` (XcodeGen) — macOS host + Xcode required.

| | |
| --- | --- |
| Build (macOS host) | `make apple-app` |
| Storage | `~/Library/Application Support/md` (sandbox container when adopted) |
| CI | `native-ci.yml` apple job (unsigned compile gate) |
| Status | 🔶 written; unsigned until a signing/notarization decision |
