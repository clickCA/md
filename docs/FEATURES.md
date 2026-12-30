# md — feature map and roadmap

md is a local-first note-taking app: plain Markdown files on disk, Git for
history and sync, and no proprietary database. This document is the product
checklist used to decide what to build next. It is intentionally honest about
what exists and what does not.

## Principles

1. **The vault is just files.** Every feature must leave notes readable without
   md — no sidecar state that breaks when the app is gone.
2. **Sync is ordinary Git.** No custom sync server; GitHub (or any Git remote)
   is the transport.
3. **Write first, organize second.** Capture and reading stay fast and calm;
   organization lives in the drawer and Source control, not in toolbars.
4. **Nothing disappears silently.** Destructive actions confirm, and anything
   committed can be recovered from Git history.

## Feature map

Status legend: **Done** = in the Android build; **Next** = P1, planned right
after this iteration; **Later** = P2, valuable but not urgent; **Idea** = to
validate with users.

### Capture and writing

| Capability | Status | Notes |
|---|---|---|
| Plain Markdown notes | Done | `.md` files in the vault; autosave every 500 ms |
| Reading view + raw editor toggle | Done | serif reading face, code blocks, tables, task lists, quotes |
| Inline images and Obsidian embeds | Done | `![](assets/x.png)` and `![[x.png]]` resolved from the vault |
| Wiki-links `[[Note]]` | Done | tap to open a note; unresolved links create or report a missing target |
| Tags in notes | Done | `#tag` and `#parent/child` inline or in YAML frontmatter; filter from the drawer; add/remove from the reader |
| Folders and notes: create, rename, move, delete | Done | `⋯` menu on every tree row; names validated for cross-platform safety |
| Formatting toolbar / smart pairs | Next | bold, italic, heading, list, quote, code, link actions above the keyboard |
| Insert attachments from device | Next | pick photos/files or share into md, copy into `assets/`, insert Markdown |
| Undo / redo in the editor | Next | native text input undo is inconsistent across keyboards |
| Templates and daily notes | Later | e.g. Daily note button and note templates folder |
| Quick capture / voice memo | Later | home-screen widget or share-target that appends to `Inbox.md` |
| Handwriting / drawing | Idea | only if the audience asks; keep Markdown-first |

### Organizing

| Capability | Status | Notes |
|---|---|---|
| Nested folder tree with empty folders | Done | hidden dotfiles are no longer listed as notes |
| Full-text search | Done | incremental index in `.app-cache`, title/path/body scoring |
| Tag pane, filter, add/remove | Done | tags travel inside the Markdown; frontmatter and inline syntax supported |
| Favorites / pinned notes | Next | pin to the top of the drawer and open at launch |
| Recent notes and quick switcher on mobile | Next | desktop already has Ctrl/Cmd+K |
| Backlinks panel and unlinked mentions | Next | indexer already computes backlinks; surface them in the reader |
| Search operators and saved searches | Later | `tag:`, `path:`, `is:untracked`, recent queries |
| Automatic link updates on rename/move | Later | rewrite `[[...]]` targets when a note moves; today links resolve by filename or path |
| Graph view | Later | nice for exploration, not a substitute for folders/tags |

### Reading and review

| Capability | Status | Notes |
|---|---|---|
| Line-by-line diff of changed notes | Done | Source control → tap a changed note; additions/removals with line numbers and collapsed context |
| Git history and restore old versions | Next | per-note history browser built on `readFileAtHead` and a commit log |
| Outline / table of contents | Next | jump between headings in long notes |
| Reading settings | Later | font size, line width, serif/sans choice |
| Export and print (PDF/HTML/ZIP) | Later | share a note or the whole vault as a portable archive |
| Web clipper | Idea | share a URL into md → Markdown note |

### Sync and Git

| Capability | Status | Notes |
|---|---|---|
| Local Git repository per vault | Done | JGit on Android, git2 on desktop |
| Clone from GitHub with URL + token | Done | works without an OAuth app; token stored in SecureStore/OS keychain |
| Connect GitHub account (guided) | Done | Onboarding → Connect GitHub account: verifies a token (or device flow with a real `GITHUB_CLIENT_ID`), creates a private `md-notes` repo + Welcome vault + first push in one tap, or lists pushable repos to clone. Google accounts aren't Git hosts — sync uses GitHub. |
| GitHub device-flow login | Done (configurable) | hidden until a real `GITHUB_CLIENT_ID` is provided |
| Connect a local vault to a GitHub remote | Done | Source control → Connect GitHub remote; optional first commit & push; "Create & push" creates a private repo from the pasted token |
| Pull (rebase), commit & push, fetch | Done | local-only vaults commit locally and skip push |
| Branches: list, create, switch | Done | uncommitted changes prompt before switching |
| Conflict resolver | Done | three-way per hunk: keep local, remote or both |
| Friendly, actionable error messages | Done | JGit/git2/network exceptions mapped to plain-language steps |
| In-app Git & GitHub guide | Done | collapsible dropdown on onboarding and in Source control, with links to create repo/token |
| Automatic/background sync | Next | explicit sync is safer for now; add optional sync on app foreground / Wi-Fi |
| Hidden dotfiles excluded from changes | Done | `.gitignore`, `.gitattributes`, `.app-cache` and other dot-paths never count as unsynced notes |
| Git tags and releases inside Source control | Later | lightweight tag create/delete for vault milestones |
| Large files and Git LFS | Later | warn when images make the repository heavy |
| Multiple vaults and a vault switcher | Later | today one local vault (`my-vault`) is reopened at launch |

### Safety and trust

| Capability | Status | Notes |
|---|---|---|
| Trash / undo delete | Next | recover deleted notes without Git archaeology (especially uncommitted ones) |
| Vault backup / export ZIP | Next | one-tap copy of the vault for non-Git users |
| Secrets stay out of the vault | Done | GitHub token in SecureStore / keychain; `.app-cache` and `.git/` never indexed |
| Private-by-default option | Done | GitHub private repositories work |
| End-to-end encryption for selected notes | Later | conflicts with plain-Markdown readability; needs careful design |
| Biometric app lock | Later | device-level lock for the whole app |

### Platform and reach

| Capability | Status | Notes |
|---|---|---|
| Android app (Expo SDK 59 / RN 0.89) | Done | gesture drawer, Solar icons, light/dark themes, edge-swipe exclusion |
| Theme colours + matching app icon | Done | Orange main theme + 8 swatches (Orange, Amber, Rose, Violet, Blue, Teal, Emerald, Graphite) in Settings (gear button in the drawer) recolour links, tags, selections and highlights live; buttons stay black & white via neutral action tokens. On Android the launcher icon swaps to a matching variant (legacy, round, adaptive, monochrome themed) via activity-alias switching (Android refreshes the home screen, so reopen md if it closes). Default icon/desktop icon use the Orange artwork. |
| Search results with tags | Done | Search hits carry their note's tag chips; Tags filter stays visible while searching. |
| Automated CI and tag-driven releases | Done | `.github/workflows/ci.yml` and `release.yml`; APK + SHA-256 per tag |
| Release screenshots in notes and README | Done | `docs/screenshots/` embedded via tag-pinned URLs |
| Desktop app | Partial | browser demo + Tauri shell; shares core and Git port |
| iOS app | Template | SwiftGit2 lacks rebase; needs a libgit2 shim |
| Share into md from other apps | Later | Android share target for text/URL/images |
| Widgets / quick actions | Later | capture without opening the app |

## Priorities

### Now — shipped in this iteration

1. **Folder management** — create folders (including inside folders), new note
   in folder, rename, move and delete notes and folders, with collision checks,
   path validation and Git-history-safe confirmations.
2. **Tag management** — inline `#tags`, nested `#parent/child`, YAML
   frontmatter tags; tag section in the drawer with counts and filtering; tag
   chips in the reader; add/remove tags from the reader or a note's `⋯` menu.
3. **Diff viewer** — every changed note in Source control opens a line diff
   against the last commit (new, modified, conflicted and deleted files).
4. **Git onboarding** — collapsible Git/GitHub guide with repo and token
   links, **Connect GitHub account** (verifies a token, creates a private repo
   + vault + first push, or clones an existing repo), "Create & push" in
   Source control, and plain-language error mapping for GitHub API, JGit and
   git2/network failures.
5. **Orange main theme + theme colours that recolour the app icon** — eight
   accent swatches in Settings (gear in the drawer), Orange by default; the
   app recolours links/tags/selections instantly and on Android the launcher
   icon switches to a matching variant (including the Android 13 themed icon).
   Primary buttons and the drawer shell stay black and white.
6. **Cartoon-friendly identity** — the note-sheet "md" character as the app
   icon (legacy, adaptive, monochrome) and desktop icon, drawn from shared
   vector artwork.

### Next — highest leverage follow-ups

1. **Trash / undo delete** so removing an uncommitted note is never final.
2. **Backlinks panel** and a mobile quick switcher (the indexer already has
   the graph and search data).
3. **Attachment picker** (gallery/camera/share intent) writing to `assets/`.
4. **Pinned notes + recent notes** for faster reopening.
5. **Per-note history & restore** using the same `readFileAtHead` plumbing.
6. **Editor comfort:** formatting bar, undo/redo, outline.

### Later

- Optional background auto-sync.
- Export/share (Markdown, HTML, PDF), print.
- Reading settings and a proper table of contents.
- Multiple vaults / vault switcher; desktop parity for folder/tag/diff.
- iOS via a libgit2 shim; share target; widgets.
- Git tags, LFS hints, graph view, encryption, app lock.

## How features are verified

Every release is checked on a real Android emulator against the scenario
checklist in `.opencode/skills/android-emulator/references/md-scenarios.md`:
UI-tree assertions for behaviour, inspected screenshots for anything visual,
and a crash-log check. Clone/commit/push flows can be exercised without GitHub
against a throwaway local remote (see `docs/LOCAL_GIT_DAEMON.md`). Release
artifacts are downloaded from the GitHub Release, hash-verified and
smoke-tested before the release is announced.
