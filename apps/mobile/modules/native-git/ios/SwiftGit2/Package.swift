// swift-tools-version:5.9
import PackageDescription

// Vendored SwiftGit2 (MIT, see LICENSE.md). Upstream ships no Swift package
// manifest, so this local package is the SPM entry point for the Expo module.
let package = Package(
  name: "SwiftGit2",
  platforms: [.iOS(.v15)],
  products: [
    .library(name: "SwiftGit2", targets: ["SwiftGit2"]),
  ],
  dependencies: [
    // Prebuilt libgit2 1.3.0 (+ openssl, libssh2) as an xcframework pinned by tag.
    .package(url: "https://github.com/bdewey/static-libgit2", exact: "0.5.0"),
  ],
  targets: [
    .target(
      name: "SwiftGit2",
      dependencies: [
        .product(name: "static-libgit2", package: "static-libgit2"),
      ]
    ),
  ]
)
