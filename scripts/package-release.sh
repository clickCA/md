#!/usr/bin/env bash
# Packages the built release APK, checksum file and rendered release notes.
#
# Usage (from the repo root, after `./gradlew assembleRelease` in apps/mobile/android):
#   scripts/package-release.sh v0.1.0-alpha.5
#
# Outputs to dist/: md-<version>-android.apk, its .sha256 file and release-notes.md.
set -euo pipefail

tag="${1:?usage: scripts/package-release.sh <tag>}"
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-(alpha|beta|rc)\.[0-9]+)?$ ]] || {
  echo "Invalid release tag: $tag" >&2
  exit 1
}

version="${tag#v}"
apk="md-${version}-android.apk"
source_apk="apps/mobile/android/app/build/outputs/apk/release/app-release.apk"
template=".github/release-notes.md"

[[ -f "$source_apk" ]] || { echo "Missing built APK: $source_apk" >&2; exit 1; }
[[ -f "$template" ]] || { echo "Missing release notes template: $template" >&2; exit 1; }

rm -rf dist
mkdir -p dist
cp "$source_apk" "dist/$apk"
(cd dist && sha256sum "$apk" > "$apk.sha256")
sha="$(cut -d' ' -f1 "dist/$apk.sha256")"

sed \
  -e "s|__TAG__|${tag}|g" \
  -e "s|__APK__|${apk}|g" \
  -e "s|__SHA256__|${sha}|g" \
  "$template" > dist/release-notes.md

if grep -q '__[A-Z0-9]*__' dist/release-notes.md; then
  echo "Unreplaced placeholder in dist/release-notes.md" >&2
  exit 1
fi

echo "Packaged dist/$apk ($(wc -c < "dist/$apk") bytes)"
cat "dist/$apk.sha256"
