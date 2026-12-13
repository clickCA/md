// swift-tools-version: 5.9
import PackageDescription

// Shared Apple bindings for apps/ios + apps/macos (Phase C): UniFFI-generated
// Swift for core/vault-client (VaultSession) and core/vault-ffi (free ops).
// Regenerate with `make gen-bindings`. The Rust staticlib
// (scripts/build-apple-libs.sh) links vault_clientFFI/vault_ffiFFI symbols
// into the app targets; dummy.c placeholders keep `swift build` green
// standalone.
let package = Package(
    name: "VaultFfiClient",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "VaultFfiClient", targets: ["VaultFfiClient"])
    ],
    targets: [
        .target(name: "vault_clientFFI", path: "Sources/vault_clientFFI"),
        .target(name: "vault_ffiFFI", path: "Sources/vault_ffiFFI"),
        .target(name: "md_syntaxFFI", path: "Sources/md_syntaxFFI"),
        .target(
            name: "VaultFfiClient",
            dependencies: ["vault_clientFFI", "vault_ffiFFI", "md_syntaxFFI"],
            path: "Sources/VaultFfiClient"
        ),
    ]
)
