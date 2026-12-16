#!/usr/bin/env bash
# Assemble a local release bundle: Tauri desktop + web PWA + Android APK.
# Local twin of .github/workflows/release.yml (which builds desktop
# bundles on all three OS runners). Publishing stays a deliberate human
# step (docs/RELEASING.md) — this script never touches git/GitHub.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="$(sed -n '/^\[workspace.package\]/,/^\[/p' Cargo.toml | sed -n 's/^version = "\(.*\)"/\1/p' | head -n1)"
[ -n "$VERSION" ] || { echo "release-local: cannot read workspace version" >&2; exit 1; }

OUT="dist-release/md-$VERSION"
mkdir -p "$OUT"
echo "release-local: staging md $VERSION into $OUT"

# 1. Desktop (Tauri bundle for this host OS, if the CLI/deps are present).
if (cd apps/desktop && pnpm exec tauri build --no-bundle >/dev/null 2>&1); then
  cp target/release/md "$OUT/md-desktop" 2>/dev/null || \
  cp target/release/md.exe "$OUT/md-desktop.exe" 2>/dev/null || true
else
  echo "release-local: desktop build skipped (run 'make desktop-build'; needs Tauri system deps)" >&2
fi

# 2. Web PWA bundle.
make build-web >/dev/null
tar -czf "$OUT/md-web-native.tar.gz" -C apps/web/dist-web .

# 3. Android APK (debug build if present).
APK="apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk"
if [ -f "$APK" ]; then
  cp "$APK" "$OUT/md-android-arm64-native-debug.apk"
else
  echo "release-local: no Android APK at $APK — run 'make mobile-app' first (skipping)" >&2
fi

# 4. Checksums + draft notes.
(
  cd "$OUT"
  sha256sum md-web-native.tar.gz md-desktop* md-android-arm64-native-debug.apk 2>/dev/null > SHA256SUMS || true
)
cat > "$OUT/RELEASE_NOTES.md" <<EOF
# md $VERSION — Tauri desktop + native Android, shared Rust core

core/ owns all domain logic (Rust); desktop is a Tauri shell over
vault-client, Android is the Expo app over vault-ffi (UniFFI), web is
the same React UI on the OPFS browser backend. Sync is git, client-side.

## Artifacts
- \`md-desktop\` — Tauri desktop binary for this host (CI builds installers per OS).
- \`md-web-native.tar.gz\` — web/PWA bundle.
- \`md-android-arm64-native-debug.apk\` — Expo (React Native) debug APK, if staged.
EOF

echo "release-local: done —"
find "$OUT" -type f | sort
cat "$OUT/SHA256SUMS" 2>/dev/null || true
