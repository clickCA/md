# Architecture

```
┌──────────────────────────── apps/mobile (Expo, Android) ────────────────────────────┐
│  App.tsx  ── saved vault folder + theme colour ──▶ MobileWorkspace / VaultOnboarding  │
│  src/components  ── reader, editor, drawer, Source control, Settings, dialogs        │
│  src/lib/expoGit.ts ── NativeGitPort ──▶ native-git module (Kotlin + JGit)           │
│  src/lib/mobileCredentials.ts ──▶ expo-secure-store (Android Keystore)               │
└──────────────────────────────────────┬──────────────────────────────────────────────┘
                                       │ NativeGitPort / CredentialStore
                                       ▼
                         ┌──────────────────────────────┐
                         │ packages/core                │
                         │  port.ts, tree.ts, tags.ts   │
                         │  diff.ts, conflict.ts        │
                         │  indexer.ts, onboarding.ts   │
                         │  github-api.ts, remote-url.ts│
                         └──────────────┬───────────────┘
                                        ▼
                    vault on disk (plain .md files) + Git remote (https://)
```

## Host adapter

`NativeGitPort` (`packages/core/src/port.ts`) is the single contract:
filesystem calls (list/read/write/mkdir/delete/rename) plus git operations
(state, read at HEAD, fetch, pull --rebase, commit & push, branches,
conflict resolution, remote URL). The Android host implements it with
`expo-file-system` and the `native-git` Expo module (Kotlin + JGit).

## Data flow: editing a note

1. `listAllPaths()` feeds `buildObsidianTree(paths, statusMap)`.
2. Selecting a file calls `readFile(path)` and drops the text into the editor.
3. Keystrokes update local state; a 500 ms debounce writes the file back with
   `writeFile` and refreshes `getRepoState`.
4. The sync pill reflects uncommitted change count and conflict state.

## Data flow: resolving a conflict

1. `pullRebase()` leaves conflict markers on disk and a rebase in progress.
2. `getRepoState()` marks the file `C`, so opening it renders the resolver.
3. `parseConflictedMarkdown()` produces clean segments and hunks.
4. Each hunk is resolved to local, remote or both.
5. `compileResolvedMarkdown()` reassembles the file; unresolved hunks keep
   their raw markers.
6. Once all hunks are resolved, `markResolved()` writes and stages the file,
   then `continueRebaseOrMerge()` finishes the step.

## Search index and performance

`VaultIndexer` keeps notes in memory and persists a derived JSON cache at
`.app-cache/vault-index.json` — never the source of truth, always safe to
delete and rebuild from the Markdown files.

- Tags and lowercase search fields are cached per note at index time, so a
  query does not re-lowercase every body or re-extract tags for every hit.
- `updateSingleNote` (called after the 500 ms autosave debounce) updates memory
  immediately and coalesces disk writes behind a debounce (`flush()` forces a
  write), so rapid edits no longer rewrite the whole index on every save.
- `syncIndex()` reads Markdown files with bounded parallelism
  (`INDEX_READ_CONCURRENCY = 8`) and re-indexes only notes whose content hash
  changed; unchanged notes keep their cached tags and lowercase fields. The
  cache is flushed when the app leaves the foreground.
- The storage model, "database" bottleneck analysis, backup plan and staged
  rollout are in [`PRODUCTION.md`](PRODUCTION.md).

## Trust boundaries

- **Tokens** live in SecureStore (Android Keystore) and are handed to JGit via
  `UsernamePasswordCredentialsProvider` per call. They are never written into
  `.git/config`, remote URLs, logs or notes.
- **Remote URLs** are validated twice: `validateRemoteUrl()` in core (used by
  onboarding and Source control) and `validateRemoteUrl()` in Kotlin (used by
  `cloneRepo` and `setRemoteUrl`). Only `https://` without embedded credentials
  is accepted for token auth; `git://` is allowed only with an empty token for
  local test remotes. Displayed URLs go through `redactRemoteUrl()`.
- **Vault paths** from the UI are vault-relative and validated; `markResolved`
  and `readFileAtHead` reject absolute/`..` paths and `markResolved` resolves
  the canonical path under the vault root before writing.
- **Search cache** (`.app-cache/`) is excluded through `.git/info/exclude` and
  explicitly reset out of the index before every commit/push.
- **Reader links** only open `http(s):`/`mailto:` externally; other URI
  schemes are ignored. Images are limited to vault paths and `http(s):` URLs.
- **Release APK** is signed with a private keystore from GitHub Actions
  secrets; the public debug key is only allowed for explicit throwaway builds
  (`MD_ALLOW_DEBUG_SIGNING=1`).
- **CI/CD** actions are pinned to commit SHAs, workflow permissions are
  read-only except the single release publish step, and the release tag is
  validated before checkout.
