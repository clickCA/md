// swift-tools-version: 5.9
import PackageDescription

// Shared SwiftUI workspace for iOS + macOS (Phase E): ONE package both
// apps embed; platforms/ios and platforms/macos keep only OS chrome
// (sandbox container, navigation, menus, shortcuts). Engine access is
// the UniFFI-generated VaultSession from packages/ffi-bindings/swift;
// colors come from generated MdTokens (scripts/gen-tokens.mjs).
let package = Package(
    name: "AppleUI",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "AppleUI", targets: ["AppleUI"])
    ],
    dependencies: [
        .package(path: "../ffi-bindings/swift")
    ],
    targets: [
        .target(
            name: "AppleUI",
            // SPM package identity is the folder name ("swift"), not the
            // declared Package(name:) — product name stays VaultFfiClient.
            dependencies: [.product(name: "VaultFfiClient", package: "swift")],
            path: "Sources/AppleUI"
        )
    ]
)
