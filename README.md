# md

A local-first Markdown vault with Git-backed sync, rebuilt from the technical
blueprint. Plain `.md` files on disk, an ordinary Git remote for sync, and one
shared contract (`NativeGitPort`) implemented by every host.

## What is here

```
packages/core/          Shared TypeScript domain logic
  src/tree.ts           Raw file paths -> Obsidian-style nested folder tree
  src/conflict.ts       3-way conflict parser / reassembler
  src/port.ts           NativeGitPort contract shared by every host
  src/auth.ts           GitHub device flow + CredentialStore contract
  src/wikilinks.ts      [[wiki-link]] parsing, resolution and Markdown rewriting
  src/indexer.ts        Incremental full-text search + backlinks (.app-cache)
  src/asset-gc.ts       Orphaned image scanner for assets/
  src/onboarding.ts     Clone-via-GitHub or create-local-vault controller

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
pnpm test       # core tree + conflict parser tests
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
`bundle.active` is off in `tauri.conf.json` until app icons are added.

## Mobile app

`apps/mobile` is an Expo SDK 58 app built around the local `native-git` module:

- `App.tsx` - boots into the workspace if a vault exists, otherwise onboarding;
  loads the fonts and wraps the app in the theme provider
- `src/theme/` - the design-system palette (light + dark tokens shared with the
  desktop app), `ThemeProvider` (follows the system scheme) and the Inter /
  JetBrains Mono font setup
- `src/components/VaultOnboarding.tsx` - welcome screen with create-vault and
  clone (GitHub device flow) dialogs
- `src/components/MobileWorkspace.tsx` - 44px header with sync pill, slide-in
  drawer (`AppDrawer`) with note tree and inline search (`NoteTree`), editor,
  3-way resolver (`ConflictResolver`)
- `src/components/GitPanel.tsx` - Source control panel: branch card, branch
  list/create/switch, fetch, pull, commit & push, changed notes, abort
- Styling is NativeWind (Tailwind) over the same `--color-*` tokens as the
  desktop theme; `tailwind.config.js` maps the palette and fonts, `global.css`
  is the Tailwind entry
- `src/lib/expoGit.ts` - `NativeGitPort` over expo-file-system + `NativeGit`
- `src/lib/mobileCredentials.ts` - token in the OS keychain (SecureStore)
- `modules/native-git` - JGit (Android) / SwiftGit2 (iOS, vendored Swift
  package; see its README)

Because the module contains native code, **Expo Go cannot load it**. Build a
development client instead:

```bash
cd apps/mobile
pnpm exec expo run:android   # or run:ios on macOS
pnpm exec expo start --dev-client  # after the first build
```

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
needs no client secret and no redirect URI. iOS is currently a template: the
pinned SwiftGit2 exposes no rebase API, so `pullRebase` there only fetches, and
continue/abort throw until a libgit2 shim is added. Android (JGit) implements
the full port.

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
