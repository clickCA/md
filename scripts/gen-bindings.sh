#!/usr/bin/env bash
# Regenerate UniFFI bindings from the vault-ffi library into
# packages/ffi-bindings/{kotlin,swift}. CI drift-checks the result
# (`git diff --exit-code packages/ffi-bindings` must be clean).
# C# bindings (uniffi-bindgen-cs) are not generated yet — Windows keeps
# the JSON P/Invoke client in platforms/windows/VaultFfi.cs.
set -euo pipefail
cd "$(dirname "$0")/.."

cargo build -q -p vault-ffi
LIB="target/debug/libvault_ffi.so"

cargo run -q -p vault-ffi --bin uniffi-bindgen -- generate \
  --library "$LIB" --language kotlin \
  --out-dir packages/ffi-bindings/kotlin

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cargo run -q -p vault-ffi --bin uniffi-bindgen -- generate \
  --library "$LIB" --language swift --out-dir "$TMP"

SWIFT="packages/ffi-bindings/swift/Sources"
cp "$TMP/vault_client.swift" "$TMP/vault_ffi.swift" "$SWIFT/VaultFfiClient/"
cp "$TMP/vault_clientFFI.h" "$SWIFT/vault_clientFFI/"
cp "$TMP/vault_ffiFFI.h" "$SWIFT/vault_ffiFFI/"
# modulemaps are hand-placed (module.modulemap) and stable; only refresh
# them if the generator's copy differs in module declaration.
cp "$TMP/vault_clientFFI.modulemap" "$SWIFT/vault_clientFFI/module.modulemap"
cp "$TMP/vault_ffiFFI.modulemap" "$SWIFT/vault_ffiFFI/module.modulemap"

echo "gen-bindings: packages/ffi-bindings/{kotlin,swift} regenerated"
