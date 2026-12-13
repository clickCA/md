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
cp "$TMP"/*.swift "$SWIFT/VaultFfiClient/"
# SPM C targets expect public headers (and the modulemap) under include/.
for module in vault_client vault_ffi md_syntax; do
  cp "$TMP/${module}FFI.h" "$SWIFT/${module}FFI/include/"
  cp "$TMP/${module}FFI.modulemap" "$SWIFT/${module}FFI/include/module.modulemap"
done

echo "gen-bindings: packages/ffi-bindings/{kotlin,swift} regenerated"
