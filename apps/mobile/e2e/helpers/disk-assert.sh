#!/usr/bin/env bash
# Disk assertions for Maestro flows, for flows that need to look inside
# the app sandbox (#142).
#
# A Maestro flow cannot shell out to adb, so flows that assert on what
# was written to disk drive the UI with Maestro and verify the files
# here, e.g. from a wrapper script:
#
#   maestro test apps/mobile/e2e/03-note-write.yaml
#   apps/mobile/e2e/helpers/disk-assert.sh contains \
#     files/vaults/md/notes/hello.md "# Hello"
#
# Debug APKs are debuggable, so `adb shell run-as com.clickca.md` can
# read the sandbox (the same trick the deleted WebView e2e harness
# used; see docs/adr/2026-12-07-android-e2e.md).
#
# Usage:
#   disk-assert.sh exists  <sandbox-relative-path>
#   disk-assert.sh contains <sandbox-relative-path> <needle>
#   disk-assert.sh cat      <sandbox-relative-path>
#
# Env: ADB (default: adb on PATH, else ~/Android/Sdk/platform-tools/adb),
# ANDROID_SERIAL (optional -s serial; default: adb's only/first device),
# MD_ANDROID_PACKAGE (default: com.clickca.md).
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
