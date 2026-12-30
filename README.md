# md

A local-first Markdown vault with Git-backed sync, rebuilt from the technical
blueprint. Plain `.md` files on disk, an ordinary Git remote for sync, and one
shared contract (`NativeGitPort`) implemented by every host.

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
  src/port.ts           NativeGitPort contract shared by every host
  src/auth.ts           GitHub device flow + CredentialStore contract
  src/github.ts         GitHub onboarding links + OAuth configuration check
  src/github-api.ts     GitHub REST helpers: verify token, list repos, create repo, friendly errors
  src/git-errors.ts     Friendly, actionable JGit/git2/network error mapping
  src/wikilinks.ts      [[wiki-link]] parsing, resolution and Markdown rewriting
  src/indexer.ts        Incremental full-text search, tags + backlinks (.app-cache)
  src/asset-gc.ts       Orphaned image scanner for assets/
  src/onboarding.ts     Clone-with-token / GitHub device-flow / create-vault controller

apps/desktop/           React + Tailwind writing UI (Vite), demoable in a browser
  src/Workspace.tsx     Three-zone layout: sidebar, canvas, Git drawer
  src/lib/mockGit.ts    In-memory NativeGitPort for the browser demo
  src/lib/tauriGit.ts   NativeGitPort over Tauri commands
  src-tauri/            Rust shell: git2 engine + vault filesystem commands

apps/mobile/modules/native-git/
                        Expo module: JGit (Android) / SwiftGit2 (iOS)
```

## Run it

```bash
pnpm install
pnpm dev        # http://localhost:1420 - browser demo backed by the mock port
pnpm test       # core + mobile tests: tree, paths, tags, diff, conflicts, errors, onboarding, GitHub API, accents
pnpm build      # typecheck + production build
pnpm --filter @md/mobile typecheck   # Expo app typecheck
```

The browser demo is fully interactive: pick notes in the tree, edit and
autosave, press `Cmd/Ctrl+K` to quick-switch or create notes, toggle the reading
preview, follow `[[wiki-links]]` (unresolved ones create the note), open the
sync pill, switch branches, fetch/pull, attach a remote from the drawer's link
icon, and resolve `Shared/Meeting Notes.md` hunk by hunk with the 3-way
resolver.

## Desktop native shell

```bash
cd apps/desktop
pnpm dlx @tauri-apps/cli@2 dev
```

Requires Rust and the usual Tauri platform prerequisites. In development the
frontend reads two `localStorage` keys to reach the native port:

- `md:vault-path` - absolute path of the vault
- `md:token` - Git host personal access token

That is a development shortcut only; a production build should keep the token
in the OS keychain and select the vault through a native dialog.
`bundle.active` is off in `tauri.conf.json` (desktop bundles are not part of the alpha release; the app icon artwork lives in `src-tauri/icons/icon.png`).

## Mobile app

`apps/mobile` is an Expo SDK 59 app (React Native 0.89) built around the local
`native-git` module:

- `App.tsx` - boots into the workspace if a vault exists, otherwise onboarding;
  loads the fonts, restores the saved theme colour and wraps the app in the
  theme provider
- `assets/icon.png`, `assets/adaptive-icon.png`, `assets/monochrome-icon.png` -
  the default orange md app icon (a friendly note-sheet character writing its
  serif “md” with a pencil on a dark tile), regenerated from the vector artwork
  in `plugins/iconArtwork.js` by `node scripts/generate-icons.js`; the same
  renderer draws every accent variant at prebuild time
- `plugins/withAndroidIconVariants.js` - prebuild plugin that renders the eight
  accent icon variants into mipmap resources (legacy, round, adaptive
  foreground, Android 13 monochrome) and declares one launcher
  `activity-alias` per accent (`IconOrange`, `IconAmber`, …)
- `src/theme/` - the design-system palette (light + dark tokens shared with the
  desktop app; neutral `action` tokens keep primary buttons black and white),
  `accents.json` (single source of truth for the eight theme colours and their
  icon palettes), `ThemeProvider` (follows the system scheme and applies the
  chosen accent) and the Inter / JetBrains Mono font setup
- `src/components/VaultOnboarding.tsx` - welcome screen with create-vault,
  clone and **Connect GitHub account** dialogs: clone a GitHub repo with a
  personal access token (the token is stored only after a successful clone; it
  is optional for `git://` test remotes), or use GitHub device-flow login when
  a real `GITHUB_CLIENT_ID` is configured; collapsible Git/GitHub guide
  (`GitHelp`) with repo/token links
- `src/components/GitHubAccountDialog.tsx` - guided GitHub setup for people
  who don't use Git yet: verifies a pasted token (or device flow) through the
  GitHub API, then either creates a private `md-notes` repository, writes the
  Welcome vault and pushes the first commit in one tap, or lists the account's
  pushable repositories to clone. Google accounts can't host Git repositories,
  so sync uses GitHub.
- `src/components/MobileWorkspace.tsx` - 64px top bar with the note title, a
  sync-state icon (cloud check / upload with change count / conflict cross)
  and note actions; reading view (`NoteReader`) with inline images,
  Obsidian-style embeds and tag chips; editor; 3-way resolver
  (`ConflictResolver`); folder and note management (new folder, new note here,
  rename, move, delete) with validated portable names; tag sidebar with counts
  and filtering; **Settings** screen (gear in the drawer brand row) with the
  Theme color picker; black-and-white action buttons (`action` tokens) with
  the app icon as the onboarding hero and a monochrome notebook tile in the
  drawer; `VaultDialogs` for name/move/tag/action dialogs
- `src/components/SettingsPanel.tsx` - full-screen Settings view opened from
  the drawer's gear button: Theme color picker with eight swatches, current
  accent label and Android launcher-icon hint
- `src/components/NoteTree.tsx` - folder tree rows plus `SearchHits`, which
  render each search result with its note's tag chips
- `src/components/AppDrawer.tsx` - slide-in sidebar and its drag gestures:
  swipe in from the left edge (`useDrawerGesture`), drag the panel or the
  scrim left to close. Tags, note tree and inline search live in the drawer;
  tree rows have a `⋯` actions menu
- `src/components/GitPanel.tsx` - Source control panel: branch card, branch
  list/create/switch, fetch, pull, commit & push, changed notes with a
  line-by-line diff viewer (`DiffViewer`), inline "Connect GitHub remote" form
  (URL, token, optional first commit & push) with a **Create & push** button
  that creates a private repository from a pasted token, the Git/GitHub guide,
  abort; JGit/network errors are mapped by `friendlyGitError` to actionable
  copy and GitHub API failures by `friendlyGitHubError`
- Icons are Solar Icons (`@solar-icons/react-native`, Linear style), the same
  set and weight the groundwork shell uses
- Styling is NativeWind (Tailwind) over the same `--color-*` tokens as the
  desktop theme; `tailwind.config.js` maps the palette and fonts, `global.css`
  is the Tailwind entry
- `src/lib/expoGit.ts` - `NativeGitPort` over expo-file-system + `NativeGit`
- `src/lib/mobileCredentials.ts` - token in the OS keychain (SecureStore)
- `modules/native-git` - JGit (Android) / SwiftGit2 (iOS, vendored Swift
  package; see its README)
- `modules/native-gesture` - Android system-gesture exclusion so the left-edge
  sidebar swipe reaches the app instead of triggering the back gesture (no-op
  elsewhere)
- `modules/native-app-icon` - Android helper that switches the enabled
  launcher `activity-alias` (`IconOrange`, `IconAmber`, …) so the home-screen
  icon follows the theme colour picked in Settings (no-op on iOS/desktop)

Because the module contains native code, **Expo Go cannot load it**. Build a
development client instead:

```bash
cd apps/mobile
pnpm exec expo run:android   # or run:ios on macOS
pnpm exec expo start --dev-client  # after the first build
```

### Releases

Releases are built by the `Release` GitHub Actions workflow
(`.github/workflows/release.yml`), never uploaded from a workstation. Pushing
a version tag runs the tests and typecheck, prebuilds Android, builds the
release APK for `arm64-v8a` + `x86_64`, writes its `.sha256` file and
publishes the GitHub pre-release from `.github/release-notes.md`:

```bash
git tag v0.1.0-alpha.4 && git push origin v0.1.0-alpha.4
```

`workflow_dispatch` re-runs the same pipeline for an existing tag. The release
APK is signed with the template's development key (fine for alpha sideloads,
not for a store upload).

**Windows** needs two things for the native build:

- Long paths enabled: `LongPathsEnabled = 1` under
  `HKLM\SYSTEM\CurrentControlSet\Control\FileSystem`, then reboot. pnpm's
  `node_modules/.pnpm/<pkg>_<hash>/` layout makes CMake object paths longer than
  260 characters.
- CMake 3.31.6 (`sdkmanager "cmake;3.31.6"`). Its ninja handles long paths; the
  ninja bundled with AGP's default CMake 3.22.1 stops with
  `Filename longer than 260 characters`. `plugins/withAndroidCmake.js` pins
  the version on Windows (CI on Linux/macOS keeps the runner's CMake; set
  `MD_ANDROID_CMAKE_VERSION` to force one anywhere).

Set `GITHUB_CLIENT_ID` in `App.tsx` to your OAuth app's client id - device flow
needs no client secret and no redirect URI; until it is set, onboarding uses
the token-based clone flow. iOS is currently a template: the pinned SwiftGit2
exposes no rebase API, and `readFileAtHead` is not implemented there, so diffs
of tracked notes show an unavailable message instead of a diff. Android (JGit)
implements the full port.

### Docs

- [`docs/FEATURES.md`](docs/FEATURES.md) - feature map and roadmap for the
  note-taking app (what exists now, next priorities, later ideas)
- [`docs/LOCAL_GIT_DAEMON.md`](docs/LOCAL_GIT_DAEMON.md) - how to host a
  throwaway `git://` remote on Windows for emulator/LAN testing (including
  why the emulator uses `10.0.2.2`, export/push flags, and corporate network /
  enterprise security guidance)

### Testing on Android

`.opencode/skills/android-emulator/` is a reusable OpenCode skill for testing
the real app on an Android emulator. It carries the general scenario method
(`references/testing-playbook.md`), the md screen map, accessible labels,
coordinates, gestures and release checklist (`references/md-scenarios.md`) and
a PowerShell helper library (`scripts/android-emulator.ps1`) for
build → install → input → UI assertions → screenshots → logcat. In an OpenCode
session rooted at this repo it is discovered as `android-emulator`; anywhere
else, dot-source the script directly:

```powershell
. .\.opencode\skills\android-emulator\scripts\android-emulator.ps1
$apk = Build-AndroidApk
Start-Emulator
Install-Apk -Path $apk -Fresh
Start-App -ClearLogs
Wait-Text 'Open drawer'
Shot '01-workspace'
```

## How conflict resolution flows

1. `pullRebase` fetches and rebases; on a conflict it leaves the markers in the
   working tree and keeps the rebase in progress.
2. `parseConflictedMarkdown` splits the file into clean text and hunks
   (including diff3 `||||||| base` sections).
3. The user picks local / remote / both / a manual merge per hunk.
4. `compileResolvedMarkdown` reassembles the file. Unresolved hunks keep their
   original markers, so nothing is silently resolved.
5. When every hunk is resolved, `markResolved` writes the file and stages it,
   then `continueRebaseOrMerge` commits the step (or finishes the rebase).
