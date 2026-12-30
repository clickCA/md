**Status: alpha** — the current working build of **md**, on Expo SDK 59 (React Native 0.89).

**md** is a local-first Markdown vault: your notes are plain `.md` files on disk and syncing is ordinary Git. This is the single maintained alpha release; the earlier `v0.1.0-alpha.*` builds from the previous app generation have been removed.

## Downloads

| Platform | File | Install |
|---|---|---|
| Android (arm64-v8a + x86_64) | `__APK__` | Sideload the APK (allow installs from that source). Android 7.0+ |

Built and published by the `Release` workflow for tag `__TAG__`, signed with the project's development key.

## What works in this build

- **Onboarding & Git help** — create a local vault, clone from a GitHub URL with a personal access token (leave the token empty for `git://` test remotes), or use GitHub device-flow login once a real `GITHUB_CLIENT_ID` is configured. A collapsible **Git & GitHub guide** on onboarding and in Source control explains repo creation, tokens, cloning and syncing, with links to GitHub. JGit/network failures are mapped to plain-language steps instead of raw exceptions.
- **Reading view** — rendered headings, lists, code fences with copy, tables and quotes in a serif face; inline local images (`![](assets/x.png)`) and Obsidian embeds (`![[x.png]]`) resolved from the vault, with a labelled placeholder for missing files; wikilinks open the linked note; tag chips open the tag filter.
- **Editor** — raw markdown editor that autosaves every 500 ms; pending edits are flushed before switching notes, editing tags, renaming/moving/deleting or running Git actions. Toggle between reading view and edit mode from the top bar.
- **Folders & notes** — create folders at the root or inside a folder, create a note in a folder, rename, move and delete notes and folders from each row's `⋯` menu. Names are validated for cross-platform safety, collisions are checked, hidden dotfiles stay out of the tree/search/changes, and empty folders remain visible.
- **Tags** — inline `#tag` / `#parent/child` and YAML frontmatter tags; a Tags section in the drawer with note counts, filtering and a clear-filter control; add or remove tags from the reader or a note's `⋯` menu. Tags travel inside the Markdown files.
- **Navigation** — swipe in from the left edge to pull the sidebar open (or tap the menu button); drag it left or tap outside to close. Brand header, full-text search, tag list, folder tree with indent guides, and a footer vault/sync block.
- **Source control & diff viewer** — branch card, create/switch branches, fetch, pull with rebase, commit & push, changed-note list, abort, and an inline **Connect GitHub remote** form (URL, token, optional “Commit & push my notes now”) for local-only vaults. Tap any changed note to open a line-by-line diff against HEAD (new, modified, deleted, conflicted) with `+added` / `−removed` counts, line numbers, gap rows and an **Open note** action. A 3-way conflict resolver appears when a pull leaves conflicts (keep local / keep remote / both per section). The `.app-cache/` search index and hidden dotfiles are never committed as notes.
- **Look & feel** — Inter + JetBrains Mono, system light and dark theme, layout aligned with the groundwork shell: a 64 px top bar with the note title, an icon-only sync state (cloud check / upload with change count / conflict cross) and note actions; Solar Icons (Linear) in the same set and weight groundwork uses; 8 px controls and 12 px panels.

### Testing a local remote

For a throwaway remote without GitHub, see [`docs/LOCAL_GIT_DAEMON.md`](https://github.com/clickCA/md/blob/__TAG__/docs/LOCAL_GIT_DAEMON.md): host a bare repository with `git daemon --enable=receive-pack` on the development PC and clone `git://10.0.2.2:9418/<repo>.git` from the Android emulator. The guide also covers LAN/`adb reverse` options and organization network security. Feature roadmap: [`docs/FEATURES.md`](https://github.com/clickCA/md/blob/__TAG__/docs/FEATURES.md).

## Screenshots

| Onboarding | Reading view | Sidebar |
|:---:|:---:|:---:|
| <img src="https://raw.githubusercontent.com/clickCA/md/__TAG__/docs/screenshots/onboarding.png" width="240" alt="md onboarding screen with Create new vault and Clone from URL"> | <img src="https://raw.githubusercontent.com/clickCA/md/__TAG__/docs/screenshots/workspace.png" width="240" alt="Welcome note in the reading view with the md top bar"> | <img src="https://raw.githubusercontent.com/clickCA/md/__TAG__/docs/screenshots/drawer.png" width="240" alt="Sidebar open over the workspace"> |

Captured on a Pixel 9 emulator (Android 16) from the `__APK__` build in this release.

## Known limitations

- `GITHUB_CLIENT_ID` in `apps/mobile/App.tsx` is a placeholder — GitHub device-flow login is hidden until an OAuth app client id is configured. Token-based cloning, local vaults and `git://` / HTTPS remotes work today.
- iOS is a template only (no rebase API wired yet in the pinned SwiftGit2, and `readFileAtHead` is not implemented, so tracked-note diffs show an unavailable message).
- Conflict resolution and remote-connect push flows are covered by unit tests/typecheck; the device E2E checklist for the new folder, tag, diff and remote flows lives in the Android emulator skill.
- Desktop bundles are not part of this release; build them from source with Tauri. The desktop adapters share the new core modules and friendly error mapping, while the new folder/tag/diff UI is mobile-first.
- The Android release keeps R8 minification off: JGit loads parts of itself reflectively and the shrunk jar failed at runtime.
- Release signing uses the template development key (fine for alpha sideloads, not for store upload), and the app is portrait-only.

## Verify

```text
SHA-256
__SHA256__  __APK__
```
