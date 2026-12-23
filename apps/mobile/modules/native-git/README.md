# native-git

Expo module backing `NativeGitPort` on mobile: JGit on Android, SwiftGit2 on
iOS. `index.ts` is the JS surface, `android/` the Kotlin implementation and
`ios/` the Swift one.

## iOS dependency

SwiftGit2 is not on CocoaPods and upstream ships no Swift package manifest, so
the iOS side is wired as:

- `ios/SwiftGit2/` - a local Swift package that vendors the MIT-licensed
  SwiftGit2 sources (upstream `master`) plus the small `Repository+NativeGit`
  additions this module calls, and depends on `bdewey/static-libgit2` 0.5.0
  (libgit2 1.3.0, openssl and libssh2 as an xcframework).
- `ios/NativeGit.podspec` - declares that package with React Native's
  `spm_dependency` helper (available since RN 0.88), which CocoaPods turns into
  a local Swift package reference during `pod install`.

Why: it is the only path that resolves without a Mac-only build step or a
private CocoaPod. The alternative - publishing/forking SwiftGit2 as a pod -
means maintaining a dead 2019 wrapper forever. `ios/SwiftGit2` is small and
pinnable; when iOS moves to the shared Rust core this package goes away.

To refresh the vendored sources, copy `SwiftGit2/*.swift` from
<https://github.com/SwiftGit2/SwiftGit2> into
`ios/SwiftGit2/Sources/SwiftGit2/` (keep `Repository+NativeGit.swift`) and bump
`static-libgit2` in `ios/SwiftGit2/Package.swift` together with
`Clibgit2.xcframework` if libgit2 changes.

The iOS build only runs in the `workflow_dispatch` `ios-build` CI job
(`macos-latest`); it cannot be compiled on Linux, so a local PR verifies the
podspec/package syntax only.
