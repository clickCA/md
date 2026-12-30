**Status: alpha** — the current working build of **md**, on Expo SDK 59 (React Native 0.89).

**md** is a local-first Markdown vault for Android: your notes are plain `.md` files on disk and syncing is ordinary Git. This is the single maintained alpha release; the earlier `v0.1.0-alpha.*` builds have been removed.

## Downloads

| Platform | File | Install |
|---|---|---|
| Android (arm64-v8a + x86_64) | `__APK__` | Sideload the APK (allow installs from that source). Android 7.0+ |

Built and published by the `Release` workflow for tag `__TAG__`, signed with md's private release key (kept in GitHub Actions secrets, never in the repo).

**Upgrading from `v0.1.0-alpha.4` or older:** those builds used the public Android debug key. Uninstall the old app first, then install this APK fresh — Android refuses to update an app whose signing key changed. Your notes are plain files in the app's vault; export or push them before uninstalling if you need them.

## What works in this build

- **Onboarding & GitHub without Git jargon** — create a local vault, use **Connect GitHub account** or Clone from URL. Connect GitHub verifies a pasted personal access token through the GitHub API, then either **creates a private `md-notes` repository, writes the Welcome vault and pushes the first commit in one tap**, or lists your pushable repositories to clone. Google accounts can't host Git repositories, so sync uses GitHub; the in-app **Git & GitHub guide** on onboarding and in Source control explains repos, tokens and syncing with links to GitHub. The chosen vault folder and theme colour persist across launches. JGit/network failures are mapped to plain-language steps instead of raw exceptions.
- **Reading view** — rendered headings, lists, code fences with copy, tables and quotes in a serif face; inline local images (`![](assets/x.png)`) and Obsidian embeds (`![[x.png]]`) resolved from the vault, with a labelled placeholder for missing files; wikilinks open the linked note; tag chips open the tag filter. Links in notes only open `http(s):`/`mailto:` externally and images are limited to the vault or `http(s):` URLs.
- **Editor** — raw markdown editor that autosaves every 500 ms; pending edits are flushed before switching notes, editing tags, renaming/moving/deleting or running Git actions. Toggle between reading view and edit mode from the top bar.
- **Folders & notes** — create folders at the root or inside a folder, create a note in a folder, rename, move and delete notes and folders from each row's `⋯` menu. Names are validated for cross-platform safety, collisions are checked, hidden dotfiles stay out of the tree/search/changes, and empty folders remain visible.
- **Tags** — inline `#tag` / `#parent/child` and YAML frontmatter tags; a Tags section in the drawer with note counts, filtering and a clear-filter control; add or remove tags from the reader or a note's `⋯` menu. Tags travel inside the Markdown files.
- **Navigation** — swipe in from the left edge to pull the sidebar open (or tap the menu button); drag it left or tap outside to close. Brand header with a settings gear, full-text search whose results show each note's tag chips, tag list, folder tree with indent guides, and a footer vault/sync block. The Files header pairs a folder-plus **New folder** icon with a labelled black-and-white **Note** pill (file-plus icon), and the search results keep the Tags filter visible while you type.
- **Source control & diff viewer** — branch card, create/switch branches, fetch, pull with rebase, commit & push, changed-note list, abort, and an inline **Connect GitHub remote** form (URL, token, optional “Commit & push my notes now”) with a one-tap **Create & push** helper that creates a private repository on your GitHub account from the pasted token; local-only vaults can connect this way. Tap any changed note to open a line-by-line diff against HEAD (new, modified, deleted, conflicted) with `+added` / `−removed` counts, line numbers, gap rows and an **Open note** action. A 3-way conflict resolver appears when a pull leaves conflicts (keep local / keep remote / both per section). The `.app-cache/` search index and hidden dotfiles are never committed as notes.
- **Look & feel** — Inter + JetBrains Mono, system light and dark theme, a 64 px top bar with the note title, an icon-only sync state (cloud check / upload with change count / conflict cross) and note actions; Solar Icons (Linear); 8 px controls and 12 px panels. The shell is black and white — primary buttons are ink (black in light mode, white in dark mode) and the drawer brand is a monochrome notebook tile — so the detailed app icon stays on the home screen and as the onboarding hero.
- **Settings & theme colour that recolours the app icon** — the gear button in the drawer opens a Settings screen with the **Theme color** picker. Orange is the main colour, with seven more accents: Amber, Rose, Violet, Blue, Teal, Emerald and Graphite. Links, tags, selections and highlights switch instantly and persist across launches. On Android the launcher icon switches with it: each accent ships as a matching legacy, round, adaptive and Android 13 monochrome icon (the note-sheet's bookmark ribbon, pencil, blush ticks and underline doodle take the accent colour on the same dark tile), so the home screen matches the theme you picked (Android refreshes the home screen when the icon changes — reopen md if it closes).
- **App icon** — a friendly note-sheet character writing its serif “md” with a pencil and a looping underline, on a dark tile in the app's ink / paper / accent palette; the wordmark is outlined so every build renders identically. The default icon is orange.
- **Smaller, cleaner, safer** — the unshipped desktop demo and the degraded iOS template were removed, leaving one focused Android codebase. GitHub tokens stay in Android Keystore-backed SecureStore and never enter remote URLs or `.git/config`; remote URLs are validated twice (`https://` without embedded credentials, or anonymous `git://` for local test remotes only); displayed URLs are redacted. `allowBackup` is off, `SYSTEM_ALERT_WINDOW` is blocked, JGit is updated to 6.10.1, and the release APK is signed with a private key. CI and Release pin every action to a commit SHA, use least-privilege permissions and Gradle caching, validate release tags, and publish only the APK, its `.sha256` and the rendered notes.

### Testing a local remote

For a throwaway remote without GitHub, see [`docs/LOCAL_GIT_DAEMON.md`](https://github.com/clickCA/md/blob/__TAG__/docs/LOCAL_GIT_DAEMON.md): host a bare repository with `git daemon --enable=receive-pack` on the development PC and clone `git://10.0.2.2:9418/<repo>.git` from the Android emulator (leave the token blank — md only sends tokens over HTTPS). Architecture notes: [`docs/ARCHITECTURE.md`](https://github.com/clickCA/md/blob/__TAG__/docs/ARCHITECTURE.md).

## Screenshots

| App icon | Onboarding | Reading view | Sidebar |
|:---:|:---:|:---:|:---:|
| <img src="https://raw.githubusercontent.com/clickCA/md/__TAG__/docs/screenshots/icon.png" width="180" alt="md app icon: a smiling note sheet with an orange bookmark and pencil on a dark tile"> | <img src="https://raw.githubusercontent.com/clickCA/md/__TAG__/docs/screenshots/onboarding.png" width="180" alt="md onboarding screen with the app-icon hero, Create new vault, Connect GitHub account and Clone from URL"> | <img src="https://raw.githubusercontent.com/clickCA/md/__TAG__/docs/screenshots/workspace.png" width="180" alt="Welcome note in the reading view with the md top bar"> | <img src="https://raw.githubusercontent.com/clickCA/md/__TAG__/docs/screenshots/drawer.png" width="180" alt="Sidebar open over the workspace"> |

Screens captured on an Android 16 (API 36) emulator from the `__APK__` build in this release.

## Known limitations

- Real GitHub writes (creating a repository, first push, cloning from the account list) are covered by unit tests and the live 401 error path on device; a full end-to-end write needs a personal access token, so it was not exercised in this alpha's device pass.
- The release signing keystore lives in GitHub Actions secrets and a local backup outside the repo; losing it means future builds cannot update-install over this one.
- Conflict-resolver flows are covered by unit tests but not yet driven end-to-end on device.
- The Android release keeps R8 minification off: JGit loads parts of itself reflectively and the shrunk jar failed at runtime.
- The app is portrait-only and built for Android; the earlier desktop demo and iOS template are not part of this or later releases.

## Verify

```text
SHA-256
__SHA256__  __APK__
```
