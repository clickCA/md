# Security

md handles personal notes and a GitHub access token, so security fixes are
treated as release blockers. Please report vulnerabilities privately through
GitHub's **Security → Report a vulnerability** on `clickCA/md` rather than a
public issue.

## What alpha.5 hardened

- **Release signing:** release APKs are signed with a private keystore held in
  GitHub Actions secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`). The public Android debug key is
  only allowed when `MD_ALLOW_DEBUG_SIGNING=1` is set explicitly for local test
  builds or the CI compile check; a release build without the keystore fails.
- **Token handling:** the GitHub PAT lives in Android Keystore-backed SecureStore
  and is handed to JGit out-of-band. It is never written into `.git/config`,
  remote URLs, logs or notes.
- **Remote URL policy (core + Kotlin):** only `https://` URLs without embedded
  credentials are accepted for authenticated remotes; anonymous `git://` is
  allowed only with an empty token for local test remotes. `http://`, `ssh://`,
  `file://`, `git@host:path` and `user:token@host` URLs are rejected with
  plain-language errors, and displayed URLs are redacted.
- **Reader:** links only open `http(s):`/`mailto:` externally; every other URI
  scheme is ignored. Images may come from vault-relative paths or `http(s):`
  URLs only.
- **Vault paths:** `markResolved` and `readFileAtHead` reject absolute or `..`
  paths; `markResolved` resolves the canonical path under the vault root before
  writing.
- **Android manifest:** `allowBackup=false`; `SYSTEM_ALERT_WINDOW` is blocked via
  `android.blockedPermissions`; no cleartext traffic opt-in.
- **Supply chain:** GitHub Actions are pinned to commit SHAs, workflows default
  to `contents: read`, checkouts use `persist-credentials: false`, the release
  tag is validated before checkout, and `contents: write`/`GH_TOKEN` are scoped
  to the publish step. The release workflow uploads only checksum + notes
  metadata as artifacts (the APK is the release asset).
- **Dependencies:** JGit bumped to 6.10.1 (CVE-2025-4949); mobile TypeScript
  upgraded to 7.1.2 and tailwindcss to 3.4.19. The unshipped desktop demo and
  iOS template (which vendored an old libgit2 without SSH host-key verification)
  were removed.

## Accepted / tracked risks

- `pnpm audit` reports advisories in transitive mobile dependencies:
  `domutils`/`css-what` (through `react-native-svg`'s unused `css-select` path)
  and `minimatch` (through `expo`'s build-time `@expo/fingerprint`). The patched
  majors are ESM-only/incompatible with the current upstream parents; overriding
  them would break `css-select 5` or Expo tooling. Re-check on every
  `react-native-svg`/Expo upgrade.
- Release minification (R8) stays off because JGit loads classes reflectively;
  no secrets are shipped in the APK.
- GitHub OAuth device flow is not shipped: connecting uses a pasted personal
  access token created from the pre-filled GitHub token page. Prefer a
  fine-grained token limited to the vault repository.
- There is no in-app sign-out/revoke button yet; clear the token from GitHub
  settings and reinstall/clear app data to remove it from the device.

## Release key custody

The keystore lives in GitHub Actions secrets and an offline backup outside the
repository (`~/.config/md-release/`). Never commit keystores, passwords or
tokens. Rotating the key requires a migration release and a fresh install.
