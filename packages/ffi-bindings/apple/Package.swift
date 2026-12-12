// swift-tools-version: 5.9
import PackageDescription

// Shared Apple FFI client for platforms/ios + platforms/macos (docs/NATIVE_PLAN.md).
// The C target wraps core/vault-ffi's C ABI (header copied from
// packages/ffi-bindings/c/vault_ffi.h — keep in sync); the Rust staticlib
// (libvault_ffi.a from `cargo build --release -p vault-ffi --target
// aarch64-apple-darwin`) links in the Xcode app targets in Phase 3/CI.
// Until that lib is staged, this package compiles standalone (dummy.c)
// so `swift build` stays green on any Mac.
let package = Package(
    name: "VaultFfiClient",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "VaultFfiClient", targets: ["VaultFfiClient"])
    ],
    targets: [
        .target(
            name: "CVaultFfi",
            path: "Sources/CVaultFfi"
        ),
        .target(
            name: "VaultFfiClient",
            dependencies: ["CVaultFfi"],
            path: "Sources/VaultFfiClient"
        ),
    ]
)
