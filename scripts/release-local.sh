#!/usr/bin/env bash
# Assemble a local release bundle for the shared-core + native-UI apps
# (docs/NATIVE_PLAN.md). Local twin of .github/workflows/native-release.yml:
# same artifacts, staged under dist-release/md-<version>/ with SHA256SUMS +
# draft notes. Windows/iOS/macOS artifacts come from the macOS/Windows CI
# runners (not producible on a Linux host). Publishing stays a deliberate
# human step (docs/RELEASING.md) — this script never touches git/GitHub.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="$(sed -n '/^\[workspace.package\]/,/^\[/p' Cargo.toml | sed -n 's/^version = "\(.*\)"/\1/p' | head -n1)"
[ -n "$VERSION" ] || { echo "release-local: cannot read workspace version" >&2; exit 1; }

OUT="dist-release/md-$VERSION"
mkdir -p "$OUT"
echo "release-local: staging md $VERSION into $OUT"

# 1. Engine library + header (C ABI/JNI for Android/Windows/Apple shells).
cargo build --release -q -p vault-ffi -p md-server
mkdir -p "$OUT/ffi"
cp target/release/libvault_ffi.so "$OUT/ffi/" 2>/dev/null || cp target/release/vault_ffi.dll "$OUT/ffi/" 2>/dev/null || true
cp packages/ffi-bindings/c/vault_ffi.h "$OUT/ffi/"
cp target/release/md-server "$OUT/ffi/" 2>/dev/null || true

# 2. Linux native app (Rust/GTK4, direct core import — single binary).
cargo build --release -q --manifest-path platforms/linux/Cargo.toml
mkdir -p "$OUT/linux-root/usr/bin"
cp platforms/linux/target/release/md "$OUT/linux-root/usr/bin/md"
tar -czf "$OUT/md-linux-x86_64-native.tar.gz" -C "$OUT/linux-root" usr
rm -rf "$OUT/linux-root"

# 3. Web PWA bundle.
make build-web >/dev/null
tar -czf "$OUT/md-web-native.tar.gz" -C platforms/web/dist-web .

# 4. Android APK (debug build if present; signed release is CI-gated).
APK="platforms/android/app/build/outputs/apk/debug/app-debug.apk"
if [ -f "$APK" ]; then
  cp "$APK" "$OUT/md-android-arm64-native-debug.apk"
else
  echo "release-local: no Android APK at $APK — run 'make android-app' first (skipping)" >&2
fi

# 5. Checksums + draft notes.
(
  cd "$OUT"
  sha256sum md-linux-x86_64-native.tar.gz md-web-native.tar.gz ffi/vault_ffi.h \
    $(ls ffi/libvault_ffi.so ffi/md-server md-android-arm64-native-debug.apk 2>/dev/null) > SHA256SUMS
)
cat > "$OUT/RELEASE_NOTES.md" <<EOF
# md $VERSION — shared Rust core + native apps

core/ owns all domain logic (Rust); each platform is a thin native UI
(see docs/NATIVE_PLAN.md). Sync is git, client-side — server/ only hosts
the web build statically.

## Artifacts
- \`md-linux-x86_64-native.tar.gz\` — GTK 4 app (usr/bin/md); needs libgtk-4.
- \`md-web-native.tar.gz\` — web/PWA bundle.
- \`md-android-arm64-native-debug.apk\` — native Compose debug APK, if staged.
- \`ffi/\` — libvault_ffi + header (+ md-server binary) for embedders/hosting.

Windows (WinUI 3), iOS/macOS (SwiftUI) artifacts are built by
native-release.yml on GitHub-hosted runners. Legacy Tauri bundles keep
shipping via release.yml until native parity.
EOF

echo "release-local: done —"
find "$OUT" -type f | sort
cat "$OUT/SHA256SUMS"
