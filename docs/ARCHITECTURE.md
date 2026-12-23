# Architecture

```
┌─────────────────────────────── hosts ───────────────────────────────┐
│                                                                     │
│  apps/desktop (Tauri 2)          apps/mobile (Expo)                  │
│  ┌───────────────────┐          ┌───────────────────────┐          │
│  │ Workspace.tsx     │          │ native-git module     │          │
│  │ (React + Tailwind)│          │ JGit / SwiftGit2      │          │
│  └─────────┬─────────┘          └───────────┬───────────┘          │
│            │ tauriGit.ts                    │ index.ts               │
└────────────┼────────────────────────────────┼───────────────────────┘
             │                                │
             ▼                                ▼
     ┌─────────────────────────────────────────────────┐
     │ packages/core                                   │
     │                                                 │
     │  port.ts      NativeGitPort (filesystem + git)  │
     │  tree.ts      paths -> nested folder tree        │
     │  conflict.ts  conflicted markdown <-> hunks      │
     └─────────────────────────────────────────────────┘
             │
             ▼
     ┌─────────────────────────────────────────────────┐
     │ vault on disk (plain .md files) + git remote     │
     └─────────────────────────────────────────────────┘
```

## Host adapters

Every host implements the same `NativeGitPort`:

| Host | Filesystem | Git | Transport |
| --- | --- | --- | --- |
| Desktop | `src-tauri/src/fs.rs` | `src-tauri/src/git.rs` (git2), with fetch-triggered pack consolidation in `odb-maintenance` | Tauri IPC |
| Mobile | Expo file APIs | JGit (Android), SwiftGit2 (iOS) | Expo Modules |
| Browser demo | `mockGit.ts` (in memory) | same mock | none |

`NativeGitPort` is deliberately small: five filesystem calls and ten git
operations. Anything a host cannot do natively can be stubbed without touching
the shared UI.

## Data flow: editing a note

1. `listAllPaths()` feeds `buildObsidianTree(paths, statusMap)`.
2. Selecting a file calls `readFile(path)` and drops the text into the editor.
3. Keystrokes update local state; a 500 ms debounce writes the file back with
   `writeFile` and refreshes `getRepoState`.
4. The sync pill reflects branch, dirty count and conflict state.

## Data flow: resolving a conflict

1. `pullRebase()` leaves conflict markers on disk and a rebase in progress.
2. `getRepoState()` marks the file `C`, so opening it renders the resolver
   instead of the editor.
3. `parseConflictedMarkdown()` produces clean segments and hunks.
4. Each hunk is resolved to local, remote, both or a manual merge.
5. `compileResolvedMarkdown()` reassembles the file; unresolved hunks keep
   their raw markers.
6. Once all hunks are resolved, `markResolved()` writes and stages the file,
   then `continueRebaseOrMerge()` commits the step or finishes the rebase.

## Trust boundaries

- All vault paths from the UI go through `safe_join` in `fs.rs`, which rejects
  absolute paths and `..` traversal.
- The Git token is passed per call into libgit2 credential callbacks; it is
  never written into the repository.
- The browser demo never touches the real filesystem.
