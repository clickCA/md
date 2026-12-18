# Releasing

`main` is integration; `release` is what ships.

**Is it one click?** No. The promote step is one click, but it only moves
`main` → `release`. Shipping still needs a locally cut tag (tag pushes made with
`GITHUB_TOKEN` do not trigger workflows), and then the Release workflow runs by
itself. Distribution surfaces (landing button, Android APK) follow
the same tag push when their feature flags/secrets are configured.

## Flow

1. **Land work on `main`** — PRs only, CI gates every change.
2. **Promote** — Actions tab → _Promote to release_ → _Run workflow_ (or
   `gh workflow run promote-release.yml`). It merges `main` → `release`
   (fast-forward when possible, merge commit otherwise).
3. **Cut a tag from the release branch** — locally, because tag pushes made
   with `GITHUB_TOKEN` do not trigger other workflows (GitHub's recursion
   guard):
   ```bash
   git fetch origin
   git tag v0.1.0-alpha.3 origin/release
   git push origin v0.1.0-alpha.3
   ```
4. **The Release workflow builds everything** — Tauri desktop bundles
   for Windows/macOS/Linux (via `tauri-action`), and the web PWA
   (`md-web-native.tar.gz`) — and attaches them to a GitHub
   **Pre-release** named after the tag. The Linux desktop job runs on
   `ubuntu-latest` and apt-installs the WebKitGTK dev libraries (see
   `release.yml`); there is no builder-image rebuild step (the former
   `md-ci` image was removed — see ADR 2026-12-13).
5. **Android APKs** — the Release workflow's native Android job builds the
   Expo app (`make mobile-app` for debug, `make mobile-app-release` for the
   release variant: engine `.so` via the NDK shims, `expo prebuild`, Gradle)
   and attaches two artifacts to the same release:
   - `md-android-arm64-native-debug.apk` — the dev-menu debug build
     (debug-signed, for development; the name is kept for compatibility).
   - `md-android-arm64-release.apk` — the minified (R8) release build,
     arm64 only, sideloadable. It is signed with the release keystore only
     when `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
     `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` are set: the workflow
     decodes the keystore to a temporary file and Gradle reads the path and
     credentials from the environment (nothing is committed). Without them
     the Expo/RN template default applies and the APK is signed with the
     debug keystore — installable, but not a store build.
   The job installs SDK platform 36, build-tools 36.0.0 and NDK 27.2.12479018.
   It builds only the arm64-v8a ABI (`ANDROID_ABIS`; x86_64 stays the default
   for the emulator), restores the Gradle cache, and uses the `android-dev`
   Cargo profile (no LTO) for the debug APK while the release APK keeps the
   `release` profile. Keep the job's `NDK_VERSION` in sync with `~/Android/env.sh`.
6. **Distribution surfaces publish themselves** — `publish-distributions.yml`
   runs on the same tag push, once enabled:

   ```bash
   gh variable set DISTRIBUTION_PUBLISH_ENABLED --body true   # landing deploy + bump PR, after the secrets exist
   gh variable set ANDROID_RELEASE_ENABLED --body true        # wait for the APK before deploying the button
   ```

   Secrets:

   | Secret                 | Value                                                                                                                                                                             |
   | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `CLOUDFLARE_API_TOKEN` | Cloudflare API token, **Pages: Edit** on `md-landing`                                                                                                                             |
   | `RELEASE_PAT`          | fine-grained PAT on `clickCA/md` — **Contents** and **Pull requests: read & write** (PRs opened with `GITHUB_TOKEN` don't trigger CI, so their required checks would never start) |
   - **Landing**: bumps `Footer.astro` to the tag, rebuilds `apps/landing/dist`,
     deploys `md-landing`, and opens an auto-merging bump PR (so the committed
     `dist` matches what the Pages project serves).
   - If `main` has moved past the tag before a bump PR runs, auto-merge
     refuses and the PR waits for a human — nothing stale ships silently.

   Manual fallback (also what to do for a one-off fix): `pnpm build:landing` +
   `wrangler pages deploy apps/landing/dist --project-name md-landing --branch main`
   for the button.

## Dry run before promoting

Rehearse the tag locally; never push it (a pushed `v*` tag builds and publishes):

```bash
git fetch origin
git merge-base --is-ancestor origin/release origin/main && echo "promote fast-forwards"
git tag -l 'v0.1.0-alpha.*' | sort -V | tail -1          # latest; the next tag is .N+1
git tag v0.1.0-alpha.18-dryrun origin/release && git describe --tags --match 'v*' origin/release
git tag -d v0.1.0-alpha.18-dryrun
```

A real tag cut from `release` produces the Pre-release `md <tag>` with the
Tauri desktop bundles + `latest.json` (Windows/macOS/Linux),
`md-web-native.tar.gz`, `md-android-arm64-native-debug.apk` and
`md-android-arm64-release.apk`. The landing
bump is a separate, gated leg: without `DISTRIBUTION_PUBLISH_ENABLED=true`
(and its `CLOUDFLARE_API_TOKEN`/`RELEASE_PAT` secrets) and
`ANDROID_RELEASE_ENABLED=true` for the APK wait, the button stays on the
previous tag.

Last dry run (2026-12-17, no tag pushed): promote was a fast-forward, the
local tag resolved to `origin/release`, and the `sed` from
`publish-distributions.yml` matched the button URL and label (2 places).
Neither gating variable was set in the repository.

## Access control (maintainers only)

Anyone who can push a `v*` tag can ship a release, so the tag namespace is the
real release permission. Keep it maintainer-only.

**In place (verified 2026-12-10):**

- `v*` tags: ruleset _v\* tags: maintainers only_ blocks creation, update and
  deletion for everyone except the admin/maintain repository roles. This is
  what actually stops a non-maintainer from publishing, and it also prevents
  re-pointing a tag while its release is in flight.
- `release` environment: required reviewer approval, deployments restricted to
  `v*` tags. Every artifact job in `release.yml` and `publish-distributions.yml`
  references it, so an unapproved tag push builds and publishes nothing.
  Approvals are requested per pending job: `create-release` runs outside the
  environment so the artifact jobs queue together and one approval covers a
  release run.
- `main`: PR required, required CI checks (Frontend, Landing, Rust), force-push
  and deletion blocked.
- `release`: force-push and deletion blocked.
- `.github/CODEOWNERS` covers the workflows, this document, and
  the workflows, so release-critical changes request a maintainer review.

**One manual step left:** move the signing/keystore/Cloudflare secrets from
repository secrets to _Settings → Environments → release → Secrets_ (their
values are not readable from the API, so this is done in the UI). Until then
the builds still work from repository secrets, but the approval gate is the
only barrier around them. Keep write access to maintainers: the _maintain_
role cannot manage secrets or environments, so release authority follows the
admin role (or a dedicated release team).

## Pre-release reliability scorecard

Fill this in before promoting `main` → `release` (and attach it to the release
PR). Guarantees and their proof map live in `docs/PRODUCT_REQUIREMENTS.md`
(REL-1..12) and `docs/TEST_STRATEGY.md`. **Any ❌ blocks the release** unless it
carries a written disposition here.

| Gate                       | Command                                                           | Threshold                       | Result |
| -------------------------- | ----------------------------------------------------------------- | ------------------------------- | ------ |
| Full gates                 | `make check`                                                      | all green                       |        |
| Data-loss scenarios        | `cargo test --workspace` (write, kill, sync, branch suites)       | 0 known failures                |        |
| Git recovery + interop     | `cargo test -p vault-core --test kill_tests --test interop_tests` | 100% pass                       |        |
| Property sweep             | `make test-property PROP_CASES=600`                               | pass                            |        |
| Index rebuild              | `cargo test -p vault-core --test search_tests`                    | 100% pass                       |        |
| Unhandled sync transitions | journal assertions in `kill_tests`                                | 0                               |        |
| Bench regression           | `make bench-check`                                                | within `tools/bench/budget.txt` |        |
| Secret scanning            | GitGuardian check on the release PR                               | pass                            |        |
| Supported-platform build   | Release workflow (Tauri Win/macOS/Linux + `latest.json`, Android APK, web tarball) | 100%           |        |

Dispositions (fill only when something is ❌):

| Gate | Why it ships anyway | Owner |
| ---- | ------------------- | ----- |
|      |                     |       |

**Count success and failure separately**: a sync that silently skips files is
a failure, never a success. A green CI badge does not by itself satisfy this
scorecard.

## Desktop updater signing

The Release desktop job passes `TAURI_SIGNING_PRIVATE_KEY` (repo secret;
move it to the `release` environment with the other secrets above) to
`tauri-action` with `includeUpdaterJson: true`, so signed updater artifacts
and `latest.json` matching the committed `plugins.updater.pubkey` are
uploaded (see `docs/adr/2026-11-06-auto-update.md` for key custody). Local
`make desktop-build` stays unsigned unless a signing-key env is set
(RUNNING.md §2).

## Version convention

- **Artifacts carry numeric semver** (`0.1.0`).
- **Prerelease-ness lives outside the version**: tag suffix
  (`v0.1.0-alpha.N`), GitHub Pre-release flag, release title, landing copy.
- Version strings change only for real releases (`0.1.0` → `0.2.0`), never
  per alpha/beta iteration.
