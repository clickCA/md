#!/usr/bin/env bash
# Flows cannot shell out to adb, so disk asserts run beside the Maestro run:
#   maestro test apps/mobile/e2e/03-note-write.yaml
#   apps/mobile/e2e/helpers/disk-assert.sh contains files/.../hello.md "# Hello"
# Usage:
#   disk-assert.sh exists  <sandbox-relative-path>
#   disk-assert.sh contains <sandbox-relative-path> <needle>
#   disk-assert.sh cat      <sandbox-relative-path>
# Env: ADB, ANDROID_SERIAL (optional), MD_ANDROID_PACKAGE (default com.clickca.md).
# Debug APKs are debuggable, so run-as can read the sandbox.
set -euo pipefail

PKG="${MD_ANDROID_PACKAGE:-com.clickca.md}"

ADB_BIN="${ADB:-}"
if [ -z "$ADB_BIN" ]; then
  if command -v adb >/dev/null 2>&1; then
    ADB_BIN=adb
  elif [ -n "${ANDROID_HOME:-}" ] && [ -x "$ANDROID_HOME/platform-tools/adb" ]; then
    ADB_BIN="$ANDROID_HOME/platform-tools/adb"
  elif [ -x "$HOME/Android/Sdk/platform-tools/adb" ]; then
    ADB_BIN="$HOME/Android/Sdk/platform-tools/adb"
  else
    echo "disk-assert: adb not found (set ADB, ANDROID_HOME, or install the Android SDK)" >&2
    exit 1
  fi
fi

ADB_ARGS=()
if [ -n "${ANDROID_SERIAL:-}" ]; then
  ADB_ARGS=(-s "$ANDROID_SERIAL")
fi

run_as() {
  "$ADB_BIN" "${ADB_ARGS[@]}" shell run-as "$PKG" "$@"
}

fail() {
  echo "disk-assert: $*" >&2
  exit 1
}

case "${1:-}" in
  exists)
    [ "$#" -eq 2 ] || fail "usage: disk-assert.sh exists <path>"
    run_as test -f -- "$2" || fail "expected file to exist in sandbox: $2"
    ;;
  contains)
    [ "$#" -eq 3 ] || fail "usage: disk-assert.sh contains <path> <needle>"
    content="$(run_as cat -- "$2")" || fail "expected file to exist in sandbox: $2"
    case "$content" in
      *"$3"*) ;;
      *) fail "expected $2 to contain: $3" ;;
    esac
    ;;
  cat)
    [ "$#" -eq 2 ] || fail "usage: disk-assert.sh cat <path>"
    run_as cat -- "$2" || fail "expected file to exist in sandbox: $2"
    ;;
  *)
    fail "usage: disk-assert.sh exists|contains|cat <path> [needle]"
    ;;
esac
