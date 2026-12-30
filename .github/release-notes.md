**Status: alpha** — the current working build of **md**, on Expo SDK 59 (React Native 0.89).

**md** is a local-first Markdown vault: your notes are plain `.md` files on disk and syncing is ordinary Git. This is the single maintained alpha release; the earlier `v0.1.0-alpha.*` builds from the previous app generation have been removed.

## Downloads

| Platform | File | Install |
|---|---|---|
| Android (arm64-v8a + x86_64) | `__APK__` | Sideload the APK (allow installs from that source). Android 7.0+ |

Built and published by the `Release` workflow for tag `__TAG__`, signed with the project's development key.

## What works in this build

- **Onboarding** — create a local vault, or clone from a GitHub URL through the device flow.
- **Reading view** — rendered headings, lists, code fences with copy, tables and quotes in a serif face; inline local images (`![](assets/x.png)`) and Obsidian embeds (`![[x.png]]`) resolved from the vault, with a labelled placeholder for missing files; wikilinks open the linked note.
- **Editor** — raw markdown editor that autosaves every 500 ms; toggle between reading view and edit mode from the top bar.
- **Navigation** — swipe in from the left edge to pull the sidebar open (or tap the menu button); drag it left or tap outside to close. Brand header, full-text search, folder tree with indent guides, and a footer vault/sync block.
- **Source control** — branch card, create/switch branches, fetch, pull with rebase, commit & push, changed-note list, abort; a 3-way conflict resolver appears when a pull leaves conflicts (keep local / keep remote / both per section). The `.app-cache/` search index is never committed.
- **Look & feel** — Inter + JetBrains Mono, system light and dark theme, layout aligned with the groundwork shell: a 64 px top bar with the note title, an icon-only sync state (cloud check / upload with change count / conflict cross) and note actions; Solar Icons (Linear) in the same set and weight groundwork uses; 8 px controls and 12 px panels.

## Screenshots

| Onboarding | Reading view | Sidebar |
|:---:|:---:|:---:|
| <img src="https://raw.githubusercontent.com/clickCA/md/__TAG__/docs/screenshots/onboarding.png" width="240" alt="md onboarding screen with Create new vault and Clone from URL"> | <img src="https://raw.githubusercontent.com/clickCA/md/__TAG__/docs/screenshots/workspace.png" width="240" alt="Welcome note in the reading view with the md top bar"> | <img src="https://raw.githubusercontent.com/clickCA/md/__TAG__/docs/screenshots/drawer.png" width="240" alt="Sidebar open over the workspace"> |

Captured on a Pixel 9 emulator (Android 16) from the `__APK__` build in this release.

## Known limitations

- iOS is a template only (no rebase API wired yet in the pinned SwiftGit2).
- `GITHUB_CLIENT_ID` in `apps/mobile/App.tsx` is a placeholder — the GitHub device-flow clone needs an OAuth app client id to be filled in. Local vaults and any existing `git://` / `file://` / HTTPS remote work.
- The Android release keeps R8 minification off: JGit loads parts of itself reflectively and the shrunk jar failed at runtime.
- Desktop bundles are not part of this release; build them from source with Tauri.

## Verify

```text
SHA-256
__SHA256__  __APK__
```
