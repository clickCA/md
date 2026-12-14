#!/usr/bin/env bash
# Regenerate UniFFI bindings from the vault-ffi library into
# apps/generated/kotlin-bindings (Android is the only native mobile shell;
# desktop talks to vault-client directly via Tauri commands).
# CI drift-checks the result (`git diff --exit-code apps/generated/kotlin-bindings`).
set -euo pipefail
cd "$(dirname "$0")/.."

cargo build -q -p vault-ffi
LIB="target/debug/libvault_ffi.so"

cargo run -q -p vault-ffi --bin uniffi-bindgen -- generate \
  --library "$LIB" --language kotlin \
  --out-dir apps/generated/kotlin-bindings

echo "gen-bindings: apps/generated/kotlin-bindings regenerated"
