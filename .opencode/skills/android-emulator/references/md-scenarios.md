# md — Android test profile

Product-specific facts for testing **md** on the Android emulator. General method: `testing-playbook.md`. Helpers: `../scripts/android-emulator.ps1`.

Target build: `v0.1.0-alpha.4` (`e4fe7a4`, tag `v0.1.0-alpha.4`; labels read from source and re-checked with `Show-Ui` on `Pixel_9` 1080×2424). Last full
release baseline: `eada437` / `v0.1.0-alpha.3` on 2026-12-30. Alpha.4 adds the cartoon note-sheet app icon (legacy, adaptive foreground on `#101010`,
monochrome), eight accent swatches in a new Settings screen that recolour the app and switch the Android launcher icon, the guided Connect GitHub account flow +
Source control Create & push helper, tag chips on search results, and a black-and-white shell (ink buttons, onboarding app-icon hero, monochrome drawer tile).

Alpha.4 device pass (2026-12-30, pipeline release APK `md-0.1.0-alpha.4-android.apk` — compare with the published `.sha256` — on `Pixel_9` 1080×2424,
Android 16/API 36, plus a local release build of the same commit on that AVD) verified:
- onboarding: app-icon hero, ink buttons `Create new vault` / `Connect GitHub account` / `Clone from URL`; GitHub dialog opens with token field, orange
  `Open GitHub to create a token` link, Google footnote, disabled `Connect GitHub`; real 401 for `ghp_invalidtoken123` shows the friendly "GitHub didn’t accept
  that token…" message; Cancel closes; the guide explains `Connect GitHub account` and that Google accounts don’t host Git.
- create vault → Welcome open, `Source control: 1 unsynced`, orange accent; drawer has the monochrome notebook tile + `Open settings` gear, Tags + Files
  (`New folder`, `+ Note` pill), and no Theme color block.
- Settings: `Current: Orange`, 8 swatches; tap Violet → app recolours and Android returns to the launcher, alias resolves `com.clickca.md/.IconViolet`,
  relaunch shows the violet workspace and `Current: Violet`; tap Orange → `.IconOrange`, relaunch orange; the app drawer shows the orange note-sheet icon;
  dark mode drawer + Settings are legible (local build).
- Search: typing `Welcome` shows the hit with `#ideas` and `#project/alpha` chips and the Tags filter still visible above.
- Source control: remote form shows the `Create a GitHub token` link and "No repository on GitHub yet?" box (`md-notes`, `Create & push`); invalid token +
  `Create & push` shows `Working…` then the friendly 401 inline, Cancel closes; `View changes in Welcome.md` → Diff (`New`, `+8 added`, `−0 removed`) →
  back → close; `Get-CrashLog` empty.
Not exercised on device in alpha.4: real GitHub writes (repo create/push/clone, device flow — no real token or OAuth client id), every E/G/A/F row, font
scale, conflict resolver.

Alpha.3 device pass (2026-12-30, release APK, `Medium_Phone_API_36` 1080×2400, dedicated emulator; labels same as Pixel_9) verified:
GitHelp accordion sections; friendly clone error for a missing `git://` repo (no Java class names); fresh vault `Source control: 1 unsynced` with `#ideas`
and `#project/alpha`; root + nested folder creation; new note in a folder; autosave flush when New note is tapped immediately after typing; invalid `NUL`
and valid rename; move note via MoveDialog; tag add (duplicate error included), remove, reader chips and drawer tag filter/clear; reopen persistence of vault
folders/notes; local-only commit; Connect GitHub remote URL validation, `git://` connect + initial push to an empty bare repo with existing commits plus an
uncommitted edit; diff viewer New / Modified / Deleted (including `Deleted` badge), Open note; delete note and empty-folder confirmation (Cancel + Delete);
invalid branch name friendly error; commit & push after deletion; dark mode drawer + Source control. Not exercised on device: conflict resolver E2E, real
GitHub OAuth device flow, real HTTPS GitHub remote errors (covered by unit tests), iOS. Re-check labels/coordinates with `Show-Ui` on a new AVD.

## Identity

| | |
|---|---|
| App | md — local-first Markdown vault with Git sync |
| Package | `com.clickca.md` |
| Stack | Expo SDK 59, React Native 0.89.1, React 19.3, JGit native module |
| Android support | 7.0+ (minSdk 24), portrait only |
| Test AVD | `Pixel_9`, 1080×2424, 420 dpi, Android 16 (API 36), gesture navigation (`navigation_mode=2`) |
| Default vault | app documents `/data/user/0/com.clickca.md/files/my-vault` |
| Hidden paths | `listAllPaths`/`listFolders` skip names starting with `.`; repo state also drops hidden paths |

`App.tsx` ships a placeholder `GITHUB_CLIENT_ID` (`isGithubOAuthConfigured` false, so GitHub login controls are hidden) and reopens the vault only when
`my-vault/.git` exists. Use `my-vault` for persistence tests; see Known gaps.

## Artifacts

- **Release (pipeline)**: `.github/workflows/release.yml`, triggered by a `v*` tag or `workflow_dispatch` with `tag`. Runs tests + typecheck, prebuilds Android,
  builds `arm64-v8a,x86_64`, publishes `md-<version>-android.apk` + `.sha256` and notes from `.github/release-notes.md`. Current `v0.1.0-alpha.4` was cut to
  replace `v0.1.0-alpha.3` (and `v0.1.0-alpha.2`), which are removed after verification so alpha.4 is the single maintained alpha. No asset hash is hard-coded
  here — compare the APK with the published `.sha256`.
- **Get the pipeline APK** (for release verification):

  ```powershell
  $dir = Join-Path $env:TEMP 'opencode\release\alpha4'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  gh release download v0.1.0-alpha.4 -R clickCA/md --dir $dir --clobber
  Get-Content (Join-Path $dir 'md-0.1.0-alpha.4-android.apk.sha256')
  (Get-FileHash (Join-Path $dir 'md-0.1.0-alpha.4-android.apk') -Algorithm SHA256).Hash.ToLower()
  $apk = Join-Path $dir 'md-0.1.0-alpha.4-android.apk'
  ```

  The two hashes must match before installing. If `v0.1.0-alpha.4` is not published yet, use `Build-AndroidApk` and re-check the tag before I.
- **Local release build**: `$apk = Build-AndroidApk` (JS bundled, no Metro). **Debug**: `-Mode Debug` — only for `run-as` access to app-private files; slower,
  not the shipped artifact.
- The release APK is signed with the template debug keystore and is **not debuggable** (`run-as` fails). `Install-Apk -Fresh` / `-r` work across local and
  pipeline builds (same key).

## State and seeding

- **Fresh onboarding (release):** `Install-Apk -Path $apk -Fresh` then `Start-App -ClearLogs`. Shows the app-icon hero tile, the md wordmark, tagline,
  three ink buttons — "Create new vault", "Connect GitHub account", "Clone from URL…" — and the guide toggle "New to Git or GitHub? Set up syncing".
  `adb -s emulator-5554 shell pm clear com.clickca.md` has the same effect.
- **Create a vault through the UI:** `Tap-Text 'Create new vault'` → "Add vault" → `Vault name` prefilled `my-vault` → `Tap-Text 'Create vault'`. Creates hidden
  `.gitignore`/`.gitattributes`, visible `Welcome.md`, and a local git repo; lands with Welcome open in reading view. Only `Welcome.md` is listed, so the top
  bar reads `Source control: 1 unsynced` and Welcome's `#ideas` / `#project/alpha` are the tag chips (count 1 each). Vault folder names are lowercased/sanitized
  to `[a-z0-9-_]` (empty → `my-vault`).
- **Existing-state relaunch:** `Start-App -ClearLogs` without `-Fresh`.
- **Seeded fixture vault (debug only):** tar a disposable fixture vault on the host, `adb push` it to `/data/local/tmp`, extract with
  `run-as com.clickca.md tar -xf … -C files` so it lands as `files/<name>/` incl. `.git/`. The `md-test` vault is **private personal data**: never print its
  contents, never open `github-recovery-codes.txt`, never leave its contents in screenshots or logs. For release checks, use fresh vaults created through
  onboarding.
- **Images in reader tests:** put a small image in the vault (debug `run-as`, e.g. under `assets/`) or reference a small remote/data image; add both
  `![](<path>)` and an Obsidian embed `![[<file>.png]]` to a note. Confirm they render inline and inspect the screenshot.

## Screen map and selectors

Selectors are `accessibilityLabel` values (shown as `[label]` in `Show-Ui`) unless marked *text*.

### Onboarding

- *text*: app-icon hero (84 px rounded tile with the note-sheet character and a soft shadow), `md`, `Local-first vault`, tagline "A local-first
  markdown vault — plain files on disk, git-backed sync underneath.", `vaults are stored on this device`. Buttons are ink black in light mode / white in dark
  (accent is reserved for links, selections and highlights): `Create new vault`, `Connect GitHub account`, `Clone from URL` (visible `Clone from URL…`).
- **Git & GitHub guide**: `Toggle Git & GitHub guide: New to Git or GitHub? Set up syncing` (expanded state). Rows: `Toggle help: The 30-second version`,
  `Toggle help: 1 · Create an empty repository on GitHub`, `Toggle help: 2 · Create an access token`, `Toggle help: 3 · Clone an existing repository` (connect
  mode: `Toggle help: 3 · Connect this local vault`), `Toggle help: Everyday sync`; one section open at a time. Link buttons: `Open github.com/new`,
  `Open Create a token with the repo scope`, `Open Manage your GitHub tokens`, `Open GitHub getting-started guide` (open the system browser).
- **Add vault** dialog: title *text* `Add vault`, label *text* `vault name`, input `Vault name` (prefilled `my-vault`, placeholder `My notes`), helper "A local
  Git repository is created in this folder on your device. You can push it to GitHub later from Source control.", `Cancel`, `Create vault` (disabled
  blank/busy), `Dismiss dialog` (backdrop), inline error text.
- **Clone from URL** dialog: title *text* `Clone from URL`, `Git URL` (placeholder `https://github.com/you/notes.git`), `Access token` (label *text*
  `access token`; placeholder `ghp_… or github_pat_…`; secure; helper "Optional for public repositories. Private repositories need a token with `repo`
  access."), `Create a GitHub token` (visible `Create a token on GitHub`; opens browser), `Vault name (optional)` (label *text* `vault name (optional)`,
  placeholder `owner-repo` or derived), helper *text* `saved on this device as <folder>`, `Cancel`, `Clone repository` (disabled blank URL/busy),
  `Dismiss dialog`, inline error.
- **Connect GitHub account** dialog (`GitHubAccountDialog`, title *text* `Connect GitHub`): intro "Sign in once and md creates a private repository for
  your notes — or opens one you already have. No Git commands needed."; input `GitHub access token` (placeholder `ghp_… or github_pat_…`, secure); link
  `Open GitHub to create a token` (visible `Open GitHub to create a token`; opens browser); helper "On GitHub tap “Generate new token (classic)”…"; buttons
  `Cancel GitHub connection` (visible `Cancel`) and `Connect GitHub` (disabled blank/busy; busy visible `Checking…`); footnote "Git sync needs a Git host
  such as GitHub — a Google account can’t store Git repositories. GitHub accounts are free." Inline error from `friendlyGitHubError` (real 401 → "GitHub
  didn’t accept that token. Create a new token (or check it wasn’t copied completely) and try again.").
  - Only with a real `GITHUB_CLIENT_ID` (device flow): `Continue with GitHub` button + `or use a token` divider; device step: title *text* `Connect GitHub`,
    `Device code <code>`, `Copy code`, `Open GitHub verification`, *text* `Waiting for approval…`, `Cancel GitHub sign-in` (close icon). With the placeholder
    id these controls are absent and the token path is always shown.
  - `choose` step (after sign-in): title *text* `Connected as @<login>`, `Use a different account` (visible `Change account`); card "Create a new private
    repository" with `New repository name` (default `md-notes`) and `Create repository and start writing` (busy `Creating repository…`); card "Use an existing
    repository" with `Choose an existing repository` (visible `Choose a repository…`); `Not now`. GitHub-created vaults always use the folder `my-vault` so
    they reopen on the next launch.
  - `repos` step: `Back to GitHub options` (visible `Back`), `Refresh repositories`, title *text* `Choose a repository`, loading *text* "Loading
    repositories from GitHub…", empty *text* "No repositories with push access were found on @<login>…", rows radio `<owner>/<repo> private` / `public`,
    `Cancel repository choice` (visible `Cancel`), `Clone selected repository` (visible `Clone & open vault`; busy `Cloning…`).
- Only with a real `GITHUB_CLIENT_ID`: `Use Access token` / `Use GitHub login` selector (Clone from URL). In GitHub-login mode: helper text, primary `Generate GitHub code`,
  device-code view (`Cancel clone`, `Device code <code>`, `Copy code`, `Open GitHub verification`, *text* `Waiting for approval, then cloning…`). With the
  placeholder id the selector and device-code view are absent (`Clone repository` is always the primary).
- Clone validation errors (in-dialog): `Enter your GitHub repository HTTPS URL first.`;
  `That doesn’t look like a repository URL. Copy the HTTPS URL from GitHub, like https://github.com/you/notes.git.` Git failures use
  `friendlyGitError(err, "clone")`.

### Workspace shell

- Top bar (64 dp): `Open drawer`; note title *text* (falls back to the vault name when no note is open); `Source control: <status>` with status `Synced`,
  `<N> unsynced` or `Conflict`; `Edit note` (reading view) or `Reading view` (editor); `New note`. Unsynced badge is a small count (e.g. `1`, `3`) on the sync
  icon.
- The pill/badge count is `changes.length` (uncommitted working-tree changes) only: a clean tree reads `Synced` even when relation is `no remote` or `ahead N`;
  `Conflict` comes from `hasConflicts`.
- Empty state: *text* `No note open. Every note is a plain markdown file in your vault.`, `<N> files in this vault` (visible notes only), second `New note`
  button. Error banner (below top bar): `Dismiss error` + friendly *text*.

### Drawer

- Scrim `Close drawer`; brand row: monochrome notebook tile (ink square with a light notebook glyph — not the detailed app icon), brand *text* `md`,
  `Local-first vault`, and the gear button `Open settings` at the right of the brand row; input `Search notes` (placeholder `Search notes`), `Clear search`.
- **Settings** (`SettingsPanel`, full-screen slide-in Modal, opened from `Open settings`): `Back`, title *text* `Settings`; card "Theme color" with palette icon,
  `Current theme color <Label>` (visible `Current: <Label>`), helper "Pick an accent. Links, tags, selections and highlights recolour instantly, and on Android
  your home-screen icon changes to match. Buttons stay black and white."; radiogroup `Theme color` with 8 radios in a 2×4 grid: `Orange theme color`,
  `Amber theme color`, `Rose theme color`, `Violet theme color`, `Blue theme color`, `Teal theme color`, `Emerald theme color`, `Graphite theme color`
  (selected ring + check). Footer hint: "Orange is the default. On Android the launcher icon follows this colour — the home screen refreshes, so reopen md if it
  closes." or, when the icon switch fails, "Theme saved, but the launcher icon didn't update. Pick it again to retry." Selecting a swatch saves the accent in
  SecureStore and switches the Android launcher alias (`.IconOrange` … `.IconGraphite`); Android can jump to the home screen while the icon refreshes — reopen
  md if it closes. The drawer itself has no Theme color block.
- **Tags** (only when the vault has tags): heading *text* `Tags`, `Toggle tags list` (expanded state); chips `Filter by tag #<tag>` (selected state, count
  *text*, e.g. `#ideas 1`); tapping toggles the filter.
- **Files** header: *text* `Files`; `New folder` (folder-plus icon button), `New note` (labelled ink pill with a plus icon + text `Note`; same label as
  the top-bar `New note`), `Collapse folders`.
- Active filter banner: *text* `Tagged #<tag> · <N> note(s)` + `Clear tag filter`; no matches → *text* `No notes with this tag.`
- Tree rows: `Toggle folder <path>` (expanded state), `Open note <path>`, and `More actions for <path>` (⋯ button on every row). Empty folders stay visible;
  note rows drop `.md`.
- Search: input `Search notes`; hits are `Open search result <path>` rows that show the note's `#tag` chips between the title and snippet (e.g.
  `#ideas`, `#project/alpha`); `Create note <query>`; no hits → *text* `No matches.` The Tags filter section stays visible above the results while searching.
  Footer: `Sync: <status>` + vault name *text* and status line `<status> · Git sync`; opens Source control. Only `my-vault` auto-reopens.

### Dialogs (workspace)

`DialogShell` wraps every dialog in `KeyboardAvoidingView` with a centred card and a `Dismiss dialog` backdrop; rows are buttons labelled by their text.

- **Entry actions** (`More actions for <path>`): title *text* `Folder “<name>”` or `Note “<name>”`; folder rows `New note here`, `New folder here`, `Rename`,
  `Move`, `Delete`, `Cancel`; note rows `Edit tags` (instead of the two "here" rows), `Rename`, `Move`, `Delete`, `Cancel`.
- **Name dialog**: new folder title `New folder` or `New folder in “<parent>”`, label/input `Folder name` (placeholder `Projects`), `Create folder`; rename
  titles `Rename folder` (`Folder name`) / `Rename note` (`Note name`, initial without `.md`, placeholder `Name`), `Rename`; `Cancel`; inline error; primary
  disabled blank/busy.
- **Move dialog**: title *text* `Move “<name>”`; *text* `Choose a destination folder`; `Move to vault root` (only when inside a folder), `Move to <folder>`,
  `Cancel move` (visible `Cancel`); inline error; no targets: *text* `There are no other folders yet. Create a folder first, then move this here.`
- **Tag editor**: title *text* `Tags`, note title; empty hint *text* `No tags on this note yet. Add one below — for example ideas or project/alpha.`; rows
  `#<tag>` + `Remove tag <tag>` (disabled while busy); label *text* `add tag`, input `New tag` (placeholder `ideas or project/alpha`), helper "Tags are saved as
  #tag at the end of the note, so they travel with your Markdown files."; `Add tag` (disabled blank/busy; stays open after adding), `Cancel`.
- **Inline errors**: `Enter a name first.`, `Names cannot start with a dot (.) — hidden files are reserved.`, `Names cannot contain “/” or “\”.`,
  `Names cannot contain < > : " | ? * or control characters.`, `That name is reserved by Windows (CON, PRN, AUX, NUL, COM1–9, LPT1–9). Choose another name.`; new-folder collision
  `A note or folder named “<name>” already exists here.`; rename collision `Something named “<name>” already exists here.` (notes include `.md`); tag
  `That isn’t a valid tag. Use letters, numbers, “_”, “-” or “/” — for example ideas or project/alpha.` and `#<tag> is already on this note.`
- **Delete confirmation** (native Android Alert): title `Delete folder “<name>”?` or `Delete note “<name>”?`; buttons `Cancel`, `Delete`.

### Editor and reader

- Editor: `Note content` (placeholder `Start writing…`), `Reading view` in the top bar. `New note` creates `Untitled.md` (then `Untitled 2.md`, …; inside a
  folder `Untitled.md` there; folder-name collisions skipped) containing `# Untitled`, opens straight in editor. Typing autosaves (~500 ms).
- Reader: title is the file name without `.md`; markdown renders in serif with JetBrains Mono code. Empty note: *text*
  `This note is empty. Tap the pencil to start writing.`
- Tag row under the title: `Filter by tag #<tag>` chips (tap = set filter and open drawer) and `Manage tags for this note` (visible `Edit tags` when the note
  has tags, else `Add tags`).
- Inline images/embeds render; a missing image shows `Image not found · <alt/label>`. Wiki-links `[[Target]]` open the resolved note; unresolved shows
  `Note not found: <target>` with `Dismiss notice`; external links open the browser. `Reading view` / `Edit note` are labels; controls are icons.

### Source control (`GitPanel`, full-screen modal)

- `Back`, title *text* `Source control`, `Refresh git state`.
- Summary: branch; relation *text* `no remote`, `in-sync`, `ahead N`, `behind N` or `diverged`; remote URL or *text*
  `No remote yet. Connect a GitHub repository to sync across devices.`; `<N> uncommitted change(s)` or *text* `Working tree clean`; `Connect GitHub remote` (no
  remote) or `Change remote URL` (visible `Change remote`).
- Error banner: `Dismiss error` + friendly message *text*.
- **Remote form** (inline when open): title *text* `Connect a GitHub remote` or `Change remote repository`; `Remote URL` (label *text* `repository HTTPS URL`,
  placeholder `https://github.com/you/notes.git`), `GitHub access token` (label *text* `access token (needed to push, and for private repos)` or
  `access token (leave blank to keep the saved token)`; placeholder `ghp_… or github_pat_…`); link `Create a GitHub token` (visible `Create a token on GitHub`;
  opens browser). When there is no remote yet: box "No repository on GitHub yet?" + helper "Paste a token above and md creates a private repository on your
  account, then pushes this vault to it.", input `New repository name` (default `md-notes`), button `Create private repository and push` (visible
  `Create & push`; busy `Working…`; calls `createGitHubRepo` then connects + pushes; success text "Created <owner>/<repo> on GitHub."). Checkbox
  `Commit and push my notes now` (visible `Commit & push my notes now`, checked by default, new remote only); inline error; `Cancel remote setup` (visible
  `Cancel`); primary `Connect and push` (new remote + checkbox on; visible `Connect & push`) or `Save remote`; busy *text* `Working…`; guide
  `Toggle Git & GitHub guide: How do I create a repo or token?`. All primaries are ink black/white (`bg-action`), not accent-filled.
- Branches: `New branch` / `Cancel new branch`, `New branch name` (placeholder `new-branch-name`), `Create branch` (visible `Create`); rows
  `Current branch <name>` (current) or `Switch to branch <name>`. Switching with uncommitted changes opens Alert `Uncommitted changes` ("…will stash your
  uncommitted changes. Switch anyway?") with `Cancel`, `Switch`.
- `Fetch`, `Pull (<N>)` (N = behind count). Commit: `Commit message` (placeholder `Note update summary...`; empty sends "Mobile note update"),
  `Commit and push <N> changes` (visible `Commit & Push (<N>)`), disabled busy or conflicts; *text* `Resolve conflicted notes before pushing.` when conflicted.
- Changed notes: *text* `Changed notes`, hint `tap to view diff`; rows `View changes in <path>` with status `M`/`U`/`C`; tapping opens **Diff** (not the note);
  empty card *text* `Working tree clean`; `Abort rebase or merge` (visible `Abort rebase / merge`) during a conflict. Guide:
  `Toggle Git & GitHub guide: How syncing works & GitHub setup`.

### Diff (`DiffViewer`, inside Source control)

- Header: `Back to changed notes` (visible `Changes`), title *text* `Diff`, `Open note` (label and visible text).
- Card: path *text*; status badge *text* `New` (U), `Modified` (M) or `Conflict` (C) — **no `Deleted` badge**; subtitle *text*
  `New note — not in the last commit yet.`, `Working file compared with the last commit.`, `Conflicted — working file compared with the last commit.` or
  `Deleted note — compared with the last commit.`; stats *text* `+<N> added` and `−<N> removed` (Unicode minus; shown when any line changed).
- Body: `Loading changes…`; error card + `Retry loading diff` (visible `Try again`); *text* `No line changes since the last commit.`; rows show old line no. |
  new line no. | `+`, `−` or blank | text; gap rows *text* `⋯ <N> unchanged line(s)`.
- Error copy: *text* `Couldn’t load the previous version of this note from Git history, so the diff isn’t available.` or
  `Couldn’t read this note to build a diff. Pull the latest changes and try again.`

### Conflict resolver (in the workspace when a note has conflict hunks)

- Banner *text* `Two versions of this note conflict. Choose which version to keep for each section.`
- Per hunk: *text* `This device (<label>)`, `Remote (<label>)`; buttons `Keep local for this section`, `Keep remote for this section`, `Both for this section`;
  resolved segments show *text* `Resolved — <choice>`.

## Coordinates (Pixel_9, 1080×2424, px)

Prefer labels; use these when a label is ambiguous (multiple `New note`) or a tap gets dropped during an animation. Measured on alpha.2 - re-measure with
`Show-Ui` after alpha.3 layout changes. On `Medium_Phone_API_36` (1080x2400) the alpha.3 top bar sits higher (bounds `[14,85][115,186]` for the menu, so
hamburger/sync/edit/new centers are y≈135) and onboarding is slightly shorter (Create new vault y≈1172) - labels are unchanged, so use `Tap-Text` there.

| Control | x, y | Notes |
|---|---|---|
| Top bar: hamburger / sync / edit-read / new note | 64,214 · 795,214 · 905,214 · 1016,214 | measured with sync badge and edit toggle visible |
| Onboarding: Create new vault button | 540,1246 | alpha.2 measurement; guide sits below; alpha.4 on Pixel_9 (1080×2424): Create new vault 540,1282, Connect GitHub account 540,1415, Clone from URL 540,1548 |
| Drawer: Open settings gear | 766,253 | Pixel_9 alpha.4 brand row `[725,212][808,294]`; Medium_Phone_API_36 `[725,133][808,215]` |
| Settings: swatch centers (Orange/Amber/Rose/Violet; Blue/Teal/Emerald/Graphite) | 192,748 · 424,748 · 656,748 · 888,748 · 192,981 · 424,981 · 656,981 · 888,981 | Pixel_9 alpha.4; re-measure with `Show-Ui` on another AVD |
| Add vault dialog: Create vault | 761,1381 | after typing a name |
| Drawer search field | near top of panel | use label `Search notes` |
| Drawer tree rows | — | labels; row ⋯ button is at the right edge |
| Long trees / dialogs | — | scroll first; labels over coordinates |

## Gestures (gesture navigation)

| Gesture | Command | Expected |
|---|---|---|
| Pull drawer open from the left edge (bottom 200 dp, excluded from back) | `Swipe 2 2050 520 2050 280` | drawer slides open; `Close drawer` appears |
| Pull drawer open starting inside the edge (mid-height) | `Swipe 80 1200 580 1200 280` | drawer opens |
| Close drawer by dragging panel/scrim left | `Swipe 500 1200 30 1200 250` | drawer closes; `Close drawer` gone |
| Close drawer by tapping the scrim | `Tap-Text 'Close drawer'` | drawer closes |
| System back gesture (right edge) with drawer open | `Swipe 1075 1200 650 1200 250` | drawer closes; `Get-ForegroundPackage` stays `com.clickca.md` |
| System back gesture with Source control open | same swipe | Diff→list→close, or close modal; app stays foreground |
| Negative: tiny slow edge drag | `Swipe 2 2050 60 2050 1200` | drawer stays closed |
| Negative: mid-screen rightward drag | `Swipe 500 1300 900 1300 280` | drawer stays closed |

Opening the drawer while editing must dismiss the keyboard and native cursor-handle popup; blur is in `MobileWorkspace` (`editorRef.blur()` when
`drawerOpen || gitOpen`). Drag gestures and system back handling live in `AppDrawer.tsx` / `native-gesture`.

**Device quirks:** release cold start can take >5 s after `Start-App`; wait for `Open drawer` / `Source control` label before tapping (don't assume immediate
foreground). `Press-Back` exits the app when the keyboard is not shown; check `adb -s emulator-5554 shell dumpsys input_method | grep mInputShown` before
`Press-Back`, or use in-app `Cancel`/`Back`/backdrop and system back gestures. Dialogs use `KeyboardAvoidingView`; confirm inputs, errors and buttons clear the
IME.

## Scenario checklist

Use this as the starting matrix for any md release or feature change. Add a row with steps, observed assertion, screenshot name and pass/fail/not-verified.
Unchecked boxes below are **not yet verified on `v0.1.0-alpha.4`** (alpha.3 checked off the folder, tag, diff, remote and help flows listed in the header;
alpha.4 re-passed the I-section smoke plus A1/A3, the icon checks, J1–J5 and K1/K2/K3/K6/K8 in the header).

### A. Fresh install and onboarding

- [ ] A1 Fresh install (`-Fresh`) → onboarding appears (no stale workspace), fonts loaded, centred text not clipped, guide toggle below buttons; screenshot.
- [ ] A2 `Create new vault` → dialog opens; blank name disables `Create vault`; `Cancel` and backdrop `Dismiss dialog` close it.
- [ ] A3 Create `my-vault` → Welcome open in reading view; title `Welcome`; `Source control: 1 unsynced` (only `Welcome.md`; `.gitignore`/`.gitattributes`
      hidden), badge `1`; drawer footer `Sync: 1 unsynced` / `1 unsynced · Git sync`; tree shows only Welcome; screenshot.
- [ ] A4 Welcome note shows current copy: headings/lists with `[[` links, "Add #ideas or #project/alpha…", "Use the ⋯ menu … rename, move or delete", `assets/`
      images, and the bullet "Open Source control to connect a Git remote or switch branches" (note copy, not an onboarding step); rendered markdown, lists
      inline; reader chips `Filter by tag #ideas` and `Filter by tag #project/alpha` + `Manage tags for this note` (visible `Edit tags`). Source yields both
      chips; verify on device.
- [ ] A5 Git guide: `Toggle Git & GitHub guide: New to Git or GitHub? Set up syncing` expands; sections `The 30-second version`,
      `1 · Create an empty repository on GitHub`, `2 · Create an access token`, `3 · Clone an existing repository`, `Everyday sync`; opening one closes the
      other; `Open github.com/new`, `Open Create a token with the repo scope`, `Open Manage your GitHub tokens`, `Open GitHub getting-started guide` open the
      browser; toggle collapses cleanly.
- [ ] A6 `Clone from URL` → `Clone repository` disabled while URL blank; `not-a-url` → inline "That doesn’t look like a repository URL…"; no
      `Use GitHub login`/`Generate GitHub code` with placeholder id; `Create a GitHub token` opens browser; `Vault name (optional)` updates
      `saved on this device as <folder>`; `Cancel`/`Dismiss dialog` close and clear the error; usable with keyboard open.
- [ ] A7 Clone failure copy (local daemon, see `docs/LOCAL_GIT_DAEMON.md`): `git://10.0.2.2:9418/missing.git` + empty token → in-dialog "Repository not found,
      or the server isn’t sharing it…"; daemon stopped → "Couldn't reach GitHub. Check your internet connection and that the repository URL is correct, then try
      again."; GitHub HTTPS with bad token → sign-in message; none contain `Exception`, `org.eclipse`, `java.`, stack traces.
- [ ] A8 Back handled cleanly on onboarding/dialogs (no crash); when the keyboard is hidden Back may exit the app — check `mInputShown` first.

### B. Workspace shell and top bar

- [ ] B1 Top bar layout: title, icon-only sync state, edit/read toggle, new note; 44 dp targets, no crowding/overlap (light + dark screenshots).
- [ ] B2 Sync icon states: green check `Synced` / amber upload + count badge `<N> unsynced` / red cross `Conflict`; label matches `Source control: …`. Pill
      ignores `ahead`/`no remote` (see Known gaps).
- [ ] B3 Empty state (no note open): copy, `<N> files in this vault` (visible notes only; `1 file` on a fresh vault), `New note` action.
- [ ] B4 Switch notes from drawer; title, mode and content update.
- [ ] B5 Drawer layout: brand, search, Tags section (`Tags`, `Toggle tags list`, `Filter by tag #<tag>` chips), Files header (`New folder`, `New note`,
      `Collapse folders`), tree rows with `More actions for <path>`, footer vault name and `Sync: …`; vault name not in top bar.

### C. Notes: create, edit, persist

- [ ] C1 `New note` (top bar) creates `Untitled.md`, opens editor with `# Untitled`; title shows `Untitled`; unsynced count rises (1 → 2).
- [ ] C2 Type/append with `Type-Text`; `Reading view` renders the new text; `Edit note` returns to editor with content intact.
- [ ] C3 Create a second note → `Untitled 2.md`; open both from drawer.
- [ ] C4 Autosave: edit, switch to another note, switch back; edits are kept.
- [ ] C5 Persistence: force-stop + `Start-App -ClearLogs` → vault reopens (`my-vault`), notes and unsynced count survive; hidden dotfiles still absent from the
      tree.
- [ ] C6 Reinstall over (`Install-Apk -Path $apk -r`) preserves data.
- [ ] C7 Special characters (`& < > ' " ( )` etc.) typed via `Type-Text` arrive intact; non-ASCII requires seeded fixture (not `Type-Text`).
- [ ] C8 Empty note shows the empty-note hint in reading view.
- [ ] C9 Autosave race — New note: type an append marker, then immediately tap `New note` (well under 500 ms) → the first note keeps the marker when reopened;
      the new note does not contain it.
- [ ] C10 Autosave race — switch note: type a marker then immediately open the drawer and `Open note <other>` → both notes have their own latest text.
- [ ] C11 Autosave race — rename/delete: type a marker then immediately open `More actions for <path>` → `Rename` (or `Delete` + confirm) → renamed note keeps
      the marker and old path is gone; deleted note stays deleted (tree, Source control + `Refresh git state`, relaunch — no ghost file). Deleting another note
      preserves the active note's edit.
- [ ] C12 Autosave race — tag edit: type a marker then immediately `Manage tags for this note` / `Edit tags` and add `race` → marker intact and `#race` appended
      at the end; removing the tag keeps the marker.

### D. Reader and content

- [ ] D1 Markdown: headings, bold/italic, lists, task lists, blockquotes, inline code, fenced code, tables, horizontal rule; inspect screenshot.
- [ ] D2 Inline image `![](assets/...)` renders and keeps aspect ratio.
- [ ] D3 Obsidian embed `![[file.png]]` renders; missing embed/file shows `Image not found · <alt/label>` (middle dot, not an em dash).
- [ ] D4 Wiki-link to an existing note opens it; unresolved link shows `Note not found: …` with dismiss; external link opens browser.
- [ ] D5 Long note scrolls smoothly; reader padding and title spacing are correct at the end.
- [ ] D6 Backlinks/notice UI if present in the current build (check `NoteReader`/`indexer` state before marking not verified).
- [ ] D7 Dark and light reading themes: contrast, code blocks, tables, links.

### E. Drawer: search, tree, folders, tags

- [ ] E1 Type in `Search notes` → results appear; tapping opens the note and closes the drawer.
- [ ] E2 No-hit query offers `Create note <query>`; creating from search opens the new note.
- [ ] E3 `Clear search` restores the tree.
- [ ] E4 Folders expand/collapse (`Toggle folder <path>`, `Collapse folders`); nested notes open; row ⋯ buttons are present.
- [ ] E5 Create root folder: `New folder` → title `New folder`; `Create folder` disabled blank; create `Projects` → `Toggle folder Projects` appears (empty
      folder stays visible), file and unsynced counts unchanged; expand/collapse works; `Cancel`/backdrop create nothing.
- [ ] E6 Nested folder: `More actions for Projects` → sheet `Folder “Projects”`; `New folder here` → title `New folder in “Projects”`; create `Alpha` → nested
      row appears and parent auto-expands.
- [ ] E7 New note here: `More actions for Projects` → `New note here` → drawer closes, `Projects/Untitled.md` is created with `# Untitled` and opens in editor;
      repeat → `Projects/Untitled 2.md`; root `New note` still creates root `Untitled.md`.
- [ ] E8 Rename note + folder: note sheet shows `Note “<name>”` and rows `Edit tags`, `Rename`, `Move`, `Delete`, `Cancel` (no "here" rows); `Rename` →
      `Rename note` / `Note name` prefilled without `.md` / `Rename` → title and active path update, content/tags intact, old row gone. Folder `Rename` →
      `Rename folder` / `Folder name` → child paths follow, open child stays open.
- [ ] E9 Move note + folder: `Move` → `Move “<name>”`, `Choose a destination folder`; root entries list folders only; a nested note also offers
      `Move to vault root` (not its current parent); moving updates the active path and content; moving a folder omits itself and its descendants;
      `Cancel`/`Cancel move` changes nothing. With no other folders the empty-target hint appears.
- [ ] E10 Delete cancel + confirm: note `Delete` → Alert `Delete note “<name>”?` with `Cancel`/`Delete`; `Cancel` keeps it; `Delete` removes it (uncommitted
      message warns it cannot be recovered from Git), selection falls to the next visible note or empty state. Folder `Delete` → Alert `Delete folder “<name>”?`
      (mentions note count inside); confirm removes children, clears expansion, no stale rows; Source control count updates.
- [ ] E11 Collision + invalid names: create `Projects` again → inline `A note or folder named “Projects” already exists here.`; rename to an existing sibling →
      `Something named “<name>” already exists here.`; `.hidden`, `a/b`, `bad?`, `CON`, trailing dot/space and >120 chars each show their inline message; dialog
      stays open with error visible above the IME; blank keeps the primary disabled.
- [ ] E12 Hidden files/folders not listed: fresh vault tree shows no `.gitignore`, `.gitattributes`, `.app-cache`; with a debug fixture containing `.secret.md`,
      `.obsidian/`, `.hidden/note.md`, none appear in tree, search, tags, move targets or Source control changes.
- [ ] E13 Move targets exclude invalid destinations: with visible `A`, `B`, nested `A/Inner`, a colliding name and hidden `.secret/` (fixture), moving `A`
      offers `B` but not `A`, `A/Inner`, `.secret` or colliding targets; moving `A/Inner` offers root and `B`; root entries never show `Move to vault root`.
- [ ] E14 Persistence after relaunch: empty folder, nested folder/note, rename and move survive force-stop + `Start-App -ClearLogs`; tree lists them after
      expanding (expansion resets); first visible note reopens; unsynced count matches changes.
- [ ] E15 Reader add tags: note without tags shows `Manage tags for this note` (visible `Add tags`) → `Tags` dialog (empty hint, `New tag` input, `Add tag`
      disabled blank, `Cancel`/`Dismiss dialog`); add `ideas` → `#ideas` row appears, dialog stays open, reader chip `Filter by tag #ideas` and `Edit tags`
      appear, drawer shows `#ideas` count 1; note ends with a `#ideas` line (verify in editor).
- [ ] E16 Nested + typed tags: add `Project/Alpha` → normalized `project/alpha` (`#project/alpha` row/chips, no separate `project` tag); `#Work` → `work`; type
      `#frombody` into a note, let it autosave (or reopen the note), then switch to reading view → chip and drawer entry appear; `# heading`, `#123`, and tags
      inside code fences/inline code do not appear.
- [ ] E17 Duplicate/invalid tags: adding `ideas` or `#IDEAS` → inline `#ideas is already on this note.` (input retained); `bad tag`, `#123`, `!!` and a 65-char
      tag → invalid-tag message; `Add tag`/remove disabled while busy; dialog remains usable; dismiss/reopen clears input and error.
- [ ] E18 Remove tag: note with a marker line, fenced code containing `#ideas`, inline code `` `#ideas` ``, and another tag → `Remove tag ideas` drops only the
      real tag (row + chip gone); marker, prose, code fence, inline code and other tags remain; removing `project/alpha` does not touch a separate `#project`
      tag; changes persist after relaunch.
- [ ] E19 Filter from reader + drawer: reader chip `Filter by tag #project/alpha` opens the drawer with banner `Tagged #project/alpha · N note(s)` and only
      matching notes (no folders); drawer chip toggles the filter; `Clear tag filter` restores the full tree/folders; `Toggle tags list` collapses/expands
      chips; `New note` clears the filter; search works while filtered and `Clear search` returns to the filtered tree; selected chip state visible in
      screenshots.

### F. Gestures, overlays and keyboard

- [ ] F1 Edge pull at bottom-left opens drawer interactively (see Gestures).
- [ ] F2 Mid-height pull starting inside the edge opens drawer.
- [ ] F3 Drag panel/scrim left closes drawer; settle state is fully closed.
- [ ] F4 Scrim tap (`Close drawer`) closes drawer.
- [ ] F5 System back gesture closes drawer, app stays foreground.
- [ ] F6 System back gesture: Diff → Source control list → closes modal, app stays foreground.
- [ ] F7 Opening drawer/panel while editing dismisses the keyboard and no cursor handle floats over the drawer.
- [ ] F8 Negative gestures: tiny slow edge drag and mid-screen drag do nothing.
- [ ] F9 Taps on drawer rows and ⋯ buttons still work (gesture handlers do not swallow taps).
- [ ] F10 `New note`/`Edit note`/`Reading view`/sync buttons all respond at their measured targets (no dead zones after top-bar changes).
- [ ] F11 Keyboard-open dialogs (`New folder`, `Rename`, `Tags`, clone): card avoids the IME, error text and primary button stay reachable, backdrop
      `Dismiss dialog` still works.

### G. Source control

- [ ] G1 Open from top-bar sync icon and from drawer footer (`Sync: …`).
- [ ] G2 Local-only state: `no remote`, `No remote yet. Connect a GitHub repository to sync across devices.`, `Connect GitHub remote`, `1 uncommitted change`
      (`Welcome.md`), `View changes in Welcome.md` with `U`, `Commit & Push (1)`, `Fetch`, `Pull (0)`.
- [ ] G3 Commit on local-only vault: `Commit & Push (1)` with empty message commits locally, push is skipped; panel shows `Working tree clean`, relation
      `no remote`, empty changed card; top bar flips to `Source control: Synced` (pill counts uncommitted changes only — confirm intended). `Fetch`/`Pull` here
      shows a friendly not-connected error with `Dismiss error` (verify copy).
- [ ] G4 Branch: `New branch` → `New branch name` → `Create branch` becomes current (`Current branch <name>`, text `current`); `Switch to branch <name>` works;
      with uncommitted changes Alert `Uncommitted changes` → `Cancel`/`Switch` (stash); empty name disables `Create branch`; duplicate → friendly "already
      exists" copy; invalid name → friendly branch-name copy.
- [ ] G5 Network/offline errors: airplane mode `Fetch`/`Pull` → readable banner (`Couldn't reach GitHub…` or fetch/pull fallback) + `Dismiss error`; clears and
      recovers after restoring network.
- [ ] G6 Changed rows open Diff: `View changes in <path>` opens Diff, not the note; `Back to changed notes` returns with state intact; `Open note` on an
      existing note closes Source control and loads it; system back from Diff returns to the list, from the list closes.
- [ ] G7 Remote form + guides: `Connect GitHub remote` opens the inline form (`Connect a GitHub remote`, `Remote URL`, `GitHub access token`, checked
      `Commit and push my notes now`); blank URL submit → `Enter the repository HTTPS URL first.`; `not-a-url` → URL validation copy; `Cancel remote setup`
      closes without attaching; form guide toggle works. With an existing remote `Change remote URL` → `Change remote repository` (no checkbox, primary
      `Save remote`). Panel guide `Toggle Git & GitHub guide: How syncing works & GitHub setup` expands connect steps (one section at a time).
- [ ] G8 Connect local vault via `git://` + initial push: daemon with `--enable=receive-pack` (see `docs/LOCAL_GIT_DAEMON.md`); `Connect GitHub remote` →
      `git://10.0.2.2:9418/<repo>.git`, empty token, checkbox on, `Connect and push` → form closes; summary shows URL, `in-sync`, `Working tree clean`; bare
      repo `main` has a commit with `Welcome.md`; top bar `Synced`. With checkbox off (`Save remote`) only origin is attached and local changes stay
      uncommitted.
- [ ] G9 Initial push with existing commits + uncommitted notes: local vault with an earlier local commit (G3) plus a new uncommitted note → connect to a fresh
      empty bare remote with checkbox on → earlier commit and newer uncommitted notes are all on remote `main`; tree clean, `in-sync`. (Unit/compile-only path
      so far.)
- [ ] G10 Failed initial connect + token rollback (needs real GitHub HTTPS repo + PAT): on a local vault with no remote, keep `Commit and push my notes now`
      checked and connect with a wrong token → initial push fails with the friendly sign-in/write-access error inline (no class names), form stays open;
      `Cancel remote setup` clears the field. The rejected token is not kept: with no previous token it is cleared; with a previous saved token (e.g. from an
      earlier clone on the device) the previous token still works for `Pull` / `Commit & Push`. If no real GitHub repo/token is available, mark not verified.
      (`Change remote` / `Save remote` on an existing remote only rewrites origin — no push, no token check.)
- [ ] G11 Clone from `git://` daemon: `Clone from URL` → `git://10.0.2.2:9418/<repo>.git`, empty token, vault name `my-vault` (so it auto-reopens) →
      `Clone repository` → workspace opens a cloned note; `Source control: Synced`; panel shows `git://…`, branch `main`, `in-sync`, `Change remote`; tree
      matches remote. Earlier device run verified clone + `Synced`; re-verify on alpha.3.
- [ ] G12 Commit & push to daemon: edit note, optionally type `Note update summary...`, `Commit & Push (<N>)` → commit appears on bare remote `main`; panel
      `in-sync`, `Working tree clean`, top bar `Synced`. Earlier run verified the commit on remote `main`.
- [ ] G13 Ahead-1 retry with receive-pack disabled: daemon with upload-pack only; edit + `Commit & Push` → local commit created, push fails; banner shows
      read-only copy mentioning `--enable=receive-pack` and no `Exception`/`org.eclipse`/`java.`; `Dismiss error` / `Refresh git state` → summary `ahead 1` (top
      bar can still read `Synced` because tree is clean); restart daemon with `--enable=receive-pack`, `Commit & Push (0)` → succeeds, `in-sync`. Earlier run
      verified local commit, `ahead 1`, error and retry.
- [ ] G14 Friendly JGit error matrix (`packages/core/src/git-errors.ts`): clone of missing repo, clone/fetch with daemon down, push to read-only daemon, wrong
      GitHub token, invalid URL, non-fast-forward (two clones, remote moved on) → plain-language copy (read-only mentions `--enable=receive-pack`; auth says
      GitHub rejected the sign-in/token; missing repo "Repository not found, or the server isn’t sharing it."; unreachable "Couldn't reach GitHub…";
      non-fast-forward "The remote has changes this device doesn’t have yet. Pull first, then commit and push again."); no `Exception`, `org.eclipse`, `java.`,
      stack traces.
- [ ] G15 New-note diff: untracked note → `View changes in <path>` → `New` badge, `New note — not in the last commit yet.`, `+N added`, `−0 removed`; every row
      `+` with new line numbers starting at 1 and blank old numbers.
- [ ] G16 Modified committed note diff: commit a multi-line note, edit a line, add a line and change a distant line → `Modified` badge,
      `Working file compared with the last commit.`, stats match; `−` row shows old line number, `+` row shows new line number, context rows show both; distant
      edits show gap `⋯ <N> unchanged line(s)`; screenshot light/dark.
- [ ] G17 Deleted committed note diff: delete a committed note via row menu + `Delete` → changed row `View changes in <path>` still shows `M`; diff badge
      `Modified` + subtitle `Deleted note — compared with the last commit.`, `+0 added`, `−N removed`, only `−` rows. `Open note` on the deleted path closes the
      panel and shows a friendly workspace error banner (verify), no crash.
- [ ] G18 Diff empty/error states: no-change case shows `No line changes since the last commit.`; loading shows `Loading changes…`; error card shows unavailable
      copy + `Retry loading diff` (`Try again`) and never fakes an all-new diff. Android may not reproduce the error path (iOS template does: no
      `readFileAtHead`); mark not verified if unexercised.
- [ ] G19 Autosave flush before Git: type a marker, immediately open Source control and `Commit & Push` → marker is in the pushed commit;
      `View changes in <path>` once the edit has autosaved shows the latest text.
- [ ] G20 Conflict: red `Conflict` state, `Resolve conflicted notes before pushing.`, `Abort rebase or merge`; resolver choices update the note. (UI path still
      needs a device run — mark not verified until exercised.)

### H. System states and lifecycle

- [ ] H1 Dark mode toggle while running (`Set-DarkMode $true`/`$false`): workspace, drawer, Source control, Diff, dialogs, onboarding all legible.
- [ ] H2 Font scale 1.3 (`Set-FontScale 1.3`, relaunch, restore `1.0`): no clipped onboarding/top-bar/drawer/dialog text; controls still reachable.
- [ ] H3 Background → foreground (`KEYCODE_HOME`, relaunch from recents or `Start-App` without clear) keeps state.
- [ ] H4 Orientation is locked portrait (rotate emulator; layout does not break).
- [ ] H5 Fresh vs upgrade install: `-Fresh` returns to onboarding; `-r` keeps the vault and opens the workspace.
- [ ] H6 Launch time and no crash (`Get-CrashLog` empty) on cold start; allow >5 s after `Start-App` and wait for `Open drawer` / `Source control:`.

### I. Release artifact (pipeline) verification

- [ ] I1 Release workflow run for the tag is green (build + publish).
- [ ] I2 `gh release view` shows expected assets; `.sha256` matches the downloaded APK and release notes show the real hash.
- [ ] I3 Install the downloaded APK (`-Fresh`), launch, onboarding renders (incl. guide toggle, `Create new vault`, `Clone from URL`).
- [ ] I4 Smoke: create vault → title/`1 unsynced` → open drawer (button and edge swipe) with Tags/Files headers → create folder + note → editor and reading view
      → reader tag chip → Source control → `View changes in …` → Diff → `Back to changed notes` → close with back gesture → `Get-CrashLog` empty.
- [ ] I5 Screenshot of the release build workspace and drawer for the record.
- [ ] I6 Report release URL, run id, commit, tag, asset size and sha256.

### J. Settings and theme colour (app + launcher icon)

- [ ] J1 Drawer has no Theme color block; gear `Open settings` in the brand row opens Settings (`Back`, title `Settings`, card `Theme color`, `Current: Orange`,
      8 swatches in 2×4, hint "Orange is the default. On Android the launcher icon follows this colour — the home screen refreshes, so reopen md if it closes.");
      `Back` returns to the workspace; screenshot.
- [ ] J2 Tap a swatch (e.g. `Blue theme color`): app recolours immediately (selected row soft tint, links/tags/primary accents, sync icon), `Current: Blue`
      updates, hint shows no failure text, and the launcher alias resolves to `com.clickca.md/.IconBlue`
      (`cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER com.clickca.md`). Android may bounce to the home
      screen while the icon refreshes; relaunch md if it closes — the workspace is already Blue.
- [ ] J3 Persistence: force-stop + `Start-App` → app opens in the chosen accent and Settings shows `Current: Blue`; the launcher alias is still `.IconBlue`.
      Pick `Orange theme color` → back to `.IconOrange` and the default palette.
- [ ] J4 Icon artwork per accent: launcher/home-screen icon shows the note-sheet "md" character in the selected accent (bookmark ribbon, pencil, blush ticks,
      underline doodle) on the dark tile; legacy/round, adaptive and Android 13 monochrome themed icon are all present.
- [ ] J5 Dark mode: Settings, drawer and workspace use the light-on-dark accent and white ink buttons; legible contrast, selected swatch ring visible.
- [ ] J6 Monochrome shell: onboarding buttons, dialog primaries, `+ Note` pill and Source control buttons are black/white while links (`Create a token on
      GitHub`, `Open GitHub to create a token`) and selections use the accent; onboarding hero shows the app icon; drawer brand is a monochrome notebook tile.
- [ ] J7 Launcher icon switch failure (unsupported platform or disabled alias target): accent still saves and recolours, hint shows "Theme saved, but the
      launcher icon didn't update. Pick it again to retry."; logcat has `[md] could not switch the launcher icon` warning, no crash.

### K. Connect GitHub account and create & push

- [ ] K1 Onboarding `Connect GitHub account` opens dialog `Connect GitHub` with token input, `Open GitHub to create a token` link, Google footnote, `Cancel`
      and `Connect GitHub` (disabled while blank).
- [ ] K2 Invalid token (e.g. `ghp_invalidtoken123`) → `Connect GitHub` shows `Checking…`, then the real GitHub 401 maps to "GitHub didn’t accept that token.
      Create a new token (or check it wasn’t copied completely) and try again." inline; no class names/stack traces; dialog stays open and editable.
- [ ] K3 `Cancel GitHub connection` / `Not now` / `Dismiss dialog` close the dialog; reopening starts at the sign-in step with a cleared token/error.
- [ ] K4 (needs real token) Valid token → `Connected as @<login>`; `Create repository and start writing` creates a private repo, pushes the first commit and
      opens the vault in the workspace with `Synced`; `Choose a repository…` lists pushable repos, `Clone & open vault` clones into `my-vault` and opens it;
      relaunch reopens `my-vault`.
- [ ] K5 (needs real `GITHUB_CLIENT_ID`) Device flow: `Continue with GitHub` → `Device code <code>`, `Copy code`, `Open GitHub verification`, `Waiting for
      approval…`, `Cancel GitHub sign-in`; approval advances to `Connected as @<login>`.
- [ ] K6 Source control → `Connect GitHub remote` → form shows `Create a GitHub token` link and (no remote) the "No repository on GitHub yet?" box with
      `New repository name` (`md-notes`) and `Create & push`; invalid token + `Create & push` shows `Working…` then the friendly 401 error inline, form
      stays open, `Cancel` closes it (screenshot).
- [ ] K7 (needs real token) `Create & push` creates a private repo and pushes the vault; success text `Created <owner>/<repo> on GitHub.`, form closes,
      summary shows the URL and `in-sync`/`Working tree clean`. `Connect & push` with a valid token + existing repo URL connects and pushes.
- [ ] K8 GitHelp (onboarding guide and Source control guide) explains `Connect GitHub account` and that Google accounts can’t host Git repositories.

## Known gaps and limitations (as of `v0.1.0-alpha.4`)

- **Alpha.3 features** (folder management, note tags/filtering, diff viewer, Git/GitHub guide, PAT clone, remote connect form, friendly errors) were exercised on
  device in the alpha.3 pass above; alpha.4 adds the app icon, accent theming + launcher-icon switching, Settings, the Connect GitHub account flow, search tag
  chips and the monochrome shell, and re-runs the smoke + icon/settings/GitHub-error checks, not every E/G/A/F row.
- **Real GitHub writes are not exercised on device** (no personal token/real OAuth client id available): repo create, push/clone from the Connect GitHub dialog
  and `Create & push` success paths are covered by unit tests and live 401 error mapping only.
- **Only `my-vault` reopens on relaunch.** Root checks `my-vault/.git` specifically; a vault created or cloned with another name works for that session but is
  not auto-opened after a force-stop. Use `my-vault` in persistence tests.
- **GitHub device flow needs a real `GITHUB_CLIENT_ID`.** With the placeholder the PAT clone path is used (works for public repos and `git://` daemons; private
  HTTPS repos need a PAT with `repo` access).
- **Top-bar sync pill counts uncommitted changes only.** It reads `Synced` when the tree is clean even if relation is `no remote` or `ahead N` (e.g. after a
  failed push or local-only commit); Source control shows the real relation.
- **Conflict resolver E2E** is covered by core unit tests but not yet driven end-to-end on device. **Initial-push with existing commits** and **token rollback
  on failed connect** are unit/compile-only until exercised against a real remote.
- **iOS** is still a template: the pinned SwiftGit2 lacks `readFileAtHead` (tracked-note diffs show a clear unavailable message) and rebase; **desktop** bundles
  are not part of the release.
- **Release signing** uses the template debug keystore; fine for alpha sideloads, not for store upload. Release builds are not debuggable. **Portrait only**, no
  tablet-specific layout.
