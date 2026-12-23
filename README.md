# git-notes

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
pnpm --filter @git-notes/mobile typecheck   # Expo app typecheck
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

- `git-notes:vault-path` - absolute path of the vault
- `git-notes:token` - Git host personal access token

That is a development shortcut only; a production build should keep the token
in the OS keychain and select the vault through a native dialog.
`bundle.active` is off in `tauri.conf.json` until app icons are added.

## Mobile app

`apps/mobile` is an Expo SDK 58 app built around the local `native-git` module:

- `App.tsx` - boots into the workspace if a vault exists, otherwise onboarding
- `src/components/VaultOnboarding.tsx` - GitHub device flow or local vault
- `src/components/MobileWorkspace.tsx` - note tree, editor, 3-way resolver,
  quick search, branch/sync sheet
- `src/lib/expoGit.ts` - `NativeGitPort` over expo-file-system + `NativeGit`
- `src/lib/mobileCredentials.ts` - token in the OS keychain (SecureStore)
- `modules/native-git` - JGit (Android) / SwiftGit2 (iOS, vendored Swift
  package; see its README)

Because the module contains native code, **Expo Go cannot load it**. Build a
development client instead:

```bash
cd apps/mobile
npx expo run:android        # or run:ios on macOS
npx expo start --dev-client # after the first build
```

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
