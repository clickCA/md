# md

A local-first Markdown vault for Android with Git-backed sync. Notes are plain
`.md` files on disk, syncing is ordinary Git (GitHub over HTTPS), and the app
is built on one shared contract (`NativeGitPort`) implemented by the Android
host (Expo Modules + JGit).

## Screenshots

| App icon | Onboarding | Reading view | Sidebar |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/icon.png" width="200" alt="md app icon: a smiling note sheet with an orange bookmark and pencil on a dark tile"> | <img src="docs/screenshots/onboarding.png" width="200" alt="md onboarding screen with the app-icon hero, Create new vault, Connect GitHub account and Clone from URL"> | <img src="docs/screenshots/workspace.png" width="200" alt="Welcome note in the reading view with the md top bar"> | <img src="docs/screenshots/drawer.png" width="200" alt="Sidebar open over the workspace"> |

Android build from `v0.1.0-alpha.4` on an Android 16 (API 36) emulator. See the
[Releases](https://github.com/clickCA/md/releases) page to download the APK.

## What is here

```
packages/core/          Shared TypeScript domain logic
  src/tree.ts           Raw file paths -> Obsidian-style nested folder tree
  src/vault-paths.ts    Portable name/path validation, collisions, move targets
  src/tags.ts           Inline #tag / #parent/child + YAML frontmatter tags
  src/diff.ts           LCS line diff with numbered rows, gaps and stats
  src/conflict.ts       3-way conflict parser / reassembler
  src/port.ts           NativeGitPort + CredentialStore contracts
  src/remote-url.ts     Remote URL policy (https only, no embedded credentials)
  src/github.ts         GitHub onboarding links
  src/github-api.ts     GitHub REST helpers: verify token, list repos, create repo, friendly errors
  src/git-errors.ts     Friendly, actionable JGit/network error mapping
  src/indexer.ts        Incremental full-text search + tags (.app-cache)
  src/onboarding.ts     Create-vault / clone-with-token / Connect GitHub account controller

apps/mobile/            Expo SDK 59 (React Native 0.89) Android app
  App.tsx               Boot, saved vault + theme restore, onboarding/workspace switch
  src/components/       Onboarding, workspace, reader/editor, drawer, Source control, Settings, dialogs
  src/theme/            Design tokens, eight accent colours (accents.json), ThemeProvider
  src/lib/              NativeGitPort adapter, SecureStore credentials, reader markdown
  modules/native-git/   Android JGit module (remote URL + path validation)
  modules/native-app-icon/  Launcher activity-alias switcher for theme-coloured icons
  modules/native-gesture/   Left-edge gesture exclusion
  plugins/              Expo prebuild plugins (icon variants, Gradle tuning, release signing)
  scripts/              Icon generator (node scripts/generate-icons.js)

scripts/package-release.sh   Packages the release APK, SHA-256 and rendered notes
docs/                   Architecture and local git daemon guide
```

The earlier browser/Tauri desktop demo and the iOS template were removed in
`v0.1.0-alpha.5`: releases have always been Android-only, and keeping an
unshipped mock shell and a degraded Swift shim meant dead code and extra attack
surface.

## Run it

```bash
pnpm install
pnpm test        # core + mobile tests (tree, paths, tags, diff, conflicts, errors, GitHub API, URLs, accents, reader)
pnpm typecheck   # TypeScript for core + mobile
pnpm dev         # start the Expo dev server (needs a development build; Expo Go cannot load native modules)
```

Because the app contains native modules, build a development client:

```bash
cd apps/mobile
pnpm exec expo run:android
pnpm exec expo start --dev-client
```

## Mobile app

- **Onboarding** — create a local vault, **Connect GitHub account** (verifies a
  pasted personal access token through the GitHub API, then creates a private
  repository, writes the Welcome vault and pushes the first commit — or lists
  pushable repositories to clone), or **Clone from URL…** with a token. The
  vault folder name and theme colour persist across launches. A collapsible
  **Git & GitHub guide** explains repos, tokens and why Google accounts can't
  host Git repositories.
- **Workspace** — 64 px top bar (title, icon-only sync state, edit/read toggle,
  new note), reading view in a serif face with inline images, Obsidian embeds,
  wikilinks and tag chips, raw Markdown editor with 500 ms autosave, folders,
  tags, rename/move/delete with portable-name validation, 3-way conflict
  resolver, and full-text search whose hits show their note's tag chips.
- **Source control** — branch card, branch list/create/switch, fetch, pull with
  rebase, commit & push, changed-note list, line-by-line diff viewer, inline
  **Connect GitHub remote** form (URL, token, optional first commit & push) with
  a one-tap **Create & push** helper, and the Git/GitHub guide. JGit/network
  errors and GitHub API failures map to plain-language copy.
- **Settings & theme colour** — the gear button in the drawer opens Settings
  with eight accent swatches (Orange default, Amber, Rose, Violet, Blue, Teal,
  Emerald, Graphite). Links, tags, selections and highlights recolour instantly
  and persist; on Android the launcher icon switches to a matching variant
  (legacy, round, adaptive, Android 13 monochrome) via `activity-alias`
  switching. The shell itself stays black and white: primary buttons use
  neutral `action` tokens, the onboarding hero is the app icon and the drawer
  brand is a monochrome notebook tile.
- **App icon** — a friendly note-sheet character writing its serif “md” with a
  pencil on a dark tile, drawn from vector artwork in `plugins/iconArtwork.js`
  (wordmark outlined from Georgia Bold). `node scripts/generate-icons.js`
  refreshes `assets/` and `docs/screenshots/icon.png`; the same renderer draws
  every accent variant at prebuild time.

## Releases

Releases are built by the `Release` GitHub Actions workflow
(`.github/workflows/release.yml`), never uploaded from a workstation. Pushing a
version tag runs tests + typecheck, prebuilds Android, builds and **signs** the
release APK for `arm64-v8a` + `x86_64`, packages it with
`scripts/package-release.sh`, writes the `.sha256` file and publishes the
GitHub pre-release from `.github/release-notes.md`:

```bash
git tag -a v0.1.0-alpha.5 -m "md v0.1.0-alpha.5" && git push origin v0.1.0-alpha.5
```

`workflow_dispatch` re-runs the same pipeline for an existing tag (the tag is
validated as `vX.Y.Z[-prerelease]` first). `versionName` and `versionCode` are
derived from the tag.

**Release signing** uses a private keystore stored only in GitHub Actions
secrets — never in the repo:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | base64 of the PKCS#12 keystore |
| `ANDROID_KEYSTORE_PASSWORD` | keystore password |
| `ANDROID_KEY_ALIAS` | key alias (`md-release`) |
| `ANDROID_KEY_PASSWORD` | key password |

`plugins/withAndroidReleaseSigning.js` wires those env vars into
`signingConfigs.release`. A release build without a keystore fails with a clear
message; local test builds and the CI compile check must opt into the public
debug key explicitly with `MD_ALLOW_DEBUG_SIGNING=1`. The debug key is never
used for a published release, so builds signed with the new key need a fresh
install over older debug-signed alphas.

The CI workflow (`.github/workflows/ci.yml`) runs tests/typecheck and an
arm64 release compile check with Gradle caching; docs-only pushes skip CI.

**Windows** needs two things for the native build:

- Long paths enabled: `LongPathsEnabled = 1` under
  `HKLM\SYSTEM\CurrentControlSet\Control\FileSystem`, then reboot. pnpm's
  `node_modules/.pnpm/<pkg>_<hash>/` layout makes CMake object paths longer than
  260 characters.
- CMake 3.31.6 (`sdkmanager "cmake;3.31.6"`). `plugins/withAndroidGradleTuning.js`
  pins it on Windows (CI keeps the runner's CMake; set
  `MD_ANDROID_CMAKE_VERSION=3.31.6` to force one anywhere) and enables Gradle's
  build cache. Release minification stays off because JGit loads classes
  reflectively.

## Security notes

- GitHub tokens live in Android Keystore-backed SecureStore (`expo-secure-store`)
  and are passed to JGit out-of-band; they are never written into `.git/config`,
  remote URLs, logs or notes.
- Remote URLs are validated in `@md/core` and again in the Kotlin module:
  `https://` without embedded credentials, or anonymous `git://` (empty token)
  for local test remotes only. Other schemes and `user:pass@host` URLs are
  rejected; displayed URLs are redacted.
- Links in notes only open `http(s):`/`mailto:` externally; images may come
  from the vault or `http(s):` — other schemes are ignored.
- `allowBackup` is off and `SYSTEM_ALERT_WINDOW` is blocked in `app.json`.
- GitHub Actions are pinned to full commit SHAs with least-privilege
  permissions, `persist-credentials: false`, and the release publish token is
  scoped to the single publish step.

## Docs

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — host contract, data flow,
  search-index performance and trust boundaries
- [`docs/PRODUCTION.md`](docs/PRODUCTION.md) — storage/backup plan, risk
  register, staged rollout and release checklist
- [`SECURITY.md`](SECURITY.md) — security hardening, accepted risks and
  reporting
- [`docs/LOCAL_GIT_DAEMON.md`](docs/LOCAL_GIT_DAEMON.md) — host a throwaway
  `git://` remote on Windows for emulator/LAN testing (never for real notes)
- `.opencode/skills/android-emulator/` — OpenCode skill for testing the real app
  on an Android emulator: scenario method, md screen map, accessible labels,
  gestures, release checklist and a PowerShell helper library
  (`scripts/android-emulator.ps1`: build → install → input → UI assertions →
  screenshots → logcat)

## How conflict resolution flows

1. `pullRebase` fetches and rebases; on a conflict it leaves the markers in the
   working tree and keeps the rebase in progress.
2. `parseConflictedMarkdown` splits the file into clean text and hunks
   (including diff3 `||||||| base` sections).
3. The user picks local / remote / both per hunk.
4. `compileResolvedMarkdown` reassembles the file. Unresolved hunks keep their
   original markers, so nothing is silently resolved.
5. When every hunk is resolved, `markResolved` writes the file and stages it,
   then `continueRebaseOrMerge` commits the step (or finishes the rebase).
