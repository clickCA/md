#!/usr/bin/env bash
# Build per-arch vault-ffi staticlibs and lipo them into fat libraries the
# Xcode projects link against:
#   target/apple-sim/libvault_ffi.a   (arm64 + x86_64 simulator slices)
#   target/apple-mac/libvault_ffi.a   (arm64 + x86_64 macOS slices)
# Used by `make apple-app` and the CI apple job. macOS-only (lipo/Xcode).
set -euo pipefail
cd "$(dirname "$0")/.."

# libgit2 (via cc) emits __chkstk_darwin stack probes on arm64 Apple
# targets, which the iOS/macOS linker cannot resolve from libSystem.
# Disabling stack-clash protection for the C deps removes the probes.
export CFLAGS="-fno-stack-clash-protection"

for triple in aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios aarch64-apple-darwin x86_64-apple-darwin; do
  rustup target add "$triple" >/dev/null 2>&1 || true
  cargo build --release -p vault-ffi --target "$triple"
done

mkdir -p target/apple-sim target/apple-mac
lipo -create \
  target/aarch64-apple-ios-sim/release/libvault_ffi.a \
  target/x86_64-apple-ios/release/libvault_ffi.a \
  -output target/apple-sim/libvault_ffi.a
lipo -create \
  target/aarch64-apple-darwin/release/libvault_ffi.a \
  target/x86_64-apple-darwin/release/libvault_ffi.a \
  -output target/apple-mac/libvault_ffi.a
echo "apple-libs: target/apple-sim/libvault_ffi.a target/apple-mac/libvault_ffi.a"
