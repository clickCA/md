# md — Android test profile

Product-specific facts for testing **md** on the Android emulator. General
method: `testing-playbook.md`. Helpers: `../scripts/android-emulator.ps1`.

Last confirmed against build `91ce93b` / release `v0.1.0-alpha.2` on 2026-12-30.
Re-check labels and coordinates with `Show-Ui` whenever the UI changes.

## Identity

| | |
|---|---|
| App | md — local-first Markdown vault with Git sync |
| Package | `com.clickca.md` |
| Stack | Expo SDK 59, React Native 0.89.1, React 19.3, JGit native module |
| Android support | 7.0+ (minSdk 24), portrait only |
| Test AVD | `Pixel_9`, 1080×2424, 420 dpi, Android 16 (API 36), gesture navigation (`navigation_mode=2`) |
| Default vault | app documents `/data/user/0/com.clickca.md/files/my-vault` |

`App.tsx` contains a placeholder `GITHUB_CLIENT_ID` and reopens the vault only
when `my-vault/.git` exists. Use `my-vault` as the vault name for persistence
tests; see Known gaps for what that means for other names.

## Artifacts

- **Release (pipeline)**: `.github/workflows/release.yml`, triggered by pushing
  a `v*` tag or `workflow_dispatch` with `tag`. It runs tests + typecheck,
  prebuilds Android, builds `arm64-v8a,x86_64`, publishes
  `md-<version>-android.apk` + `md-<version>-android.apk.sha256` and notes from
  `.github/release-notes.md`. The only maintained release is
  `v0.1.0-alpha.2` (tag on `91ce93b`; asset
  `md-0.1.0-alpha.2-android.apk`, 51.55 MB, sha256
  `fe767b67abe1e560473f7d307dfba563aac4a87b292c92723f8a4acb02dca10f`).
  Always read the current `.sha256` asset instead of trusting this file.
- **Get the pipeline APK** (do this for release verification):

  ```powershell
  $dir = Join-Path $env:TEMP 'opencode\release\alpha2'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  gh release download v0.1.0-alpha.2 -R clickCA/md --dir $dir --clobber
  Get-Content (Join-Path $dir 'md-0.1.0-alpha.2-android.apk.sha256')
  (Get-FileHash (Join-Path $dir 'md-0.1.0-alpha.2-android.apk') -Algorithm SHA256).Hash.ToLower()
  $apk = Join-Path $dir 'md-0.1.0-alpha.2-android.apk'
  ```

  The two hashes must match before installing.
- **Local release build**: `$apk = Build-AndroidApk` (JS bundled, no Metro).
- **Debug build**: `$apk = Build-AndroidApk -Mode Debug` — only for `run-as`
  access to app-private files; slower and not the shipped artifact.
- The release APK is signed with the template's debug keystore and is **not
  debuggable** (`run-as` fails). `Install-Apk -Fresh` / `-r` both work across
  local and pipeline builds because the key is the same.

## State and seeding

- **Fresh onboarding (release):** `Install-Apk -Path $apk -Fresh` then
  `Start-App -ClearLogs`. Onboarding shows the md brand, "Create new vault"
  and "Clone from URL…". With the app installed, `adb -s emulator-5554 shell pm
  clear com.clickca.md` has the same effect.
- **Create a vault through the UI:** `Tap-Text 'Create new vault'` → dialog
  "Add vault" → field `Vault name` is prefilled `my-vault` → `Tap-Text 'Create
  vault'`. Creates `.gitignore`, `.gitattributes`, `Welcome.md` and a local git
  repo; lands in the workspace with the Welcome note open in reading view.
  Folder names are lowercased and sanitized to `[a-z0-9-_]` (empty → `my-vault`).
- **Existing-state relaunch:** `Start-App -ClearLogs` without `-Fresh`.
- **Seeded fixture vault (debug only):** tar a disposable fixture vault on the
  host, `adb push` the tar to `/data/local/tmp`, and extract it with
  `run-as com.clickca.md tar -xf … -C files` so it lands as `files/<name>/`
  including `.git/`. The `md-test` vault is **private personal data**: never
  print its file contents, never open `github-recovery-codes.txt`, and never
  leave its contents in screenshots or logs. For release verification, stick
  to fresh vaults created through onboarding.
- **Images in reader tests:** put a small image into the vault (debug
  `run-as`, e.g. under `assets/`) or reference a small remote/data image; add
  both a standard `![](<path>)` and an Obsidian embed `![[<file>.png]]` to a
  note. Confirm they render inline and look at the screenshot.

## Screen map and selectors

Selectors below are `accessibilityLabel` values (shown as `[label]` in
`Show-Ui`) unless marked *text*.

### Onboarding

- *text*: `md`, `Local-first vault`, tagline, `vaults are stored on this device`.
- `Create new vault`, `Clone from URL` (visible text `Clone from URL…`).
- **Add vault** dialog: `Vault name` input (prefilled `my-vault`),
  `Cancel`, `Create vault` (disabled when the field is blank),
  `Dismiss dialog` (backdrop).
- **Clone from URL** dialog: `Git URL` (placeholder
  `https://github.com/you/notes.git`), `Vault name (optional)`, helper text
  "saved on this device as `<folder>`", `Generate GitHub code` (disabled until
  a URL is entered), `Cancel`, `Dismiss dialog`. With the placeholder OAuth
  client id the device-code request fails visibly in the dialog — that error
  path is the only clone flow testable today.

### Workspace shell

- Top bar (64 dp): `Open drawer`; note title *text* (falls back to the vault
  name when no note is open); `Source control: <status>` where status is
  `Synced`, `<N> unsynced` or `Conflict`; `Edit note` (in reading view) or
  `Reading view` (in editor); `New note`.
- Unsynced badge: small count text (e.g. `3`) near the sync icon; verify the
  `Source control: N unsynced` label and the badge in a screenshot.
- Empty state: *text* `No note open. Every note is a plain markdown file in
  your vault.`, `<N> files in this vault`, and a second `New note` button.
- Error banner: `Dismiss error` plus the message *text*.

### Drawer

- Scrim: `Close drawer`.
- Brand: *text* `md`, `Local-first vault`; search input `Search notes`
  (placeholder `Search notes`), clear button `Clear search`; section label
  *text* `Files`.
- `New note` (drawer header — ambiguous label, same as top bar and empty
  state), `Collapse folders`.
- Tree rows: `Toggle folder <path>` (with expanded state),
  `Open note <path>`. Note rows show the name without `.md`.
- Search: `Open search result <path>`, `Create note <query>`.
- Footer: `Sync: <status>` with vault name *text* and status line
  `<status> · Git sync`; opens Source control.
- Only the default vault (`my-vault`) is listed; there is no vault switcher.

### Editor and reader

- Editor: `Note content` (placeholder `Start writing…`), `Reading view`
  toggle in the top bar. New note (`New note`) creates `Untitled.md`
  (then `Untitled 2.md`, …) containing `# Untitled`, opens it straight in
  editor mode. Typing autosaves.
- Reader: title is the file name without `.md`; markdown is rendered in the
  serif face with JetBrains Mono code. Empty note shows *text* `This note is
  empty. Tap the pencil to start writing.`
- Inline images/embeds render inside the reader; a missing image shows
  `Image not found — <alt/label>`. Remote/data images pass through.
- Wiki-links `[[Target]]` open the resolved note; an unresolved link shows a
  notice `Note not found: <target>` with `Dismiss notice`. External links open
  the system browser.
- *text* `Reading view` is only an accessibility label; the visible control is
  an icon.

### Source control (`GitPanel`, full-screen modal)

- `Back`, title *text* `Source control`, `Refresh git state`.
- Summary: current branch, relation (`no remote`, ahead/behind…), remote URL or
  *text* `No remote yet. Attach one to sync across devices.`, and
  `<N> uncommitted changes` / `Working tree clean`.
- `New branch` / `Cancel new branch`, `New branch name` input (placeholder
  `new-branch-name`), `Create branch` (text `Create`). Branch rows:
  `Current branch <name>` or `Switch to branch <name>`.
- `Fetch`, `Pull (<N>)`.
- `Commit message` input (placeholder `Note update summary...`),
  `Commit and push <N> changes` (text `Commit & Push (<N>)`), disabled while
  busy or when conflicts exist. *text* `Resolve conflicted notes before
  pushing.` when conflicted.
- `Open changed note <path>` rows showing status code `M`/`U`/`C`;
  `Abort rebase or merge` when a conflict is in progress; `Dismiss error`.
- There is no "attach remote" control on mobile. A freshly created local vault
  shows `no remote`; `Fetch` / pull / push on it surface an error in the panel.

### Conflict resolver (in the workspace when a note has conflict hunks)

- Banner *text* `Two versions of this note conflict. Choose which version to
  keep for each section.`
- Per hunk: *text* `This device (<label>)`, `Remote (<label>)`; buttons
  `Keep local for this section`, `Keep remote for this section`,
  `Both for this section`; resolved segments show *text* `Resolved — <choice>`.

## Coordinates (Pixel_9, 1080×2424, px)

Prefer labels; use these when a label is ambiguous (multiple `New note`) or a
tap gets dropped during an animation.

| Control | x, y | Notes |
|---|---|---|
| Top bar: hamburger / sync / edit-read / new note | 64,214 · 795,214 · 905,214 · 1016,214 | measured with sync badge and edit toggle visible |
| Onboarding: Create new vault button | 540,1246 | when dialog closed |
| Add vault dialog: Create vault | 761,1381 | after typing a name |
| Drawer search field | near top of panel | use label `Search notes` |
| Drawer tree rows | — | labels; long trees need a scroll swipe first |

Re-measure with `Show-Ui` after layout changes; coordinates are the fallback,
not the primary selector.

## Gestures (gesture navigation)

| Gesture | Command | Expected |
|---|---|---|
| Pull drawer open from the left edge (bottom 200 dp zone, excluded from system back) | `Swipe 2 2050 520 2050 280` | drawer slides open; `Close drawer` appears |
| Pull drawer open starting inside the edge (mid-height) | `Swipe 80 1200 580 1200 280` | drawer opens |
| Close drawer by dragging panel/scrim left | `Swipe 500 1200 30 1200 250` | drawer closes; `Close drawer` gone |
| Close drawer by tapping the scrim | `Tap-Text 'Close drawer'` | drawer closes |
| System back gesture (right edge) with drawer open | `Swipe 1075 1200 650 1200 250` | drawer closes; `Get-ForegroundPackage` stays `com.clickca.md` |
| System back gesture with Source control open | same swipe | modal closes; app stays foreground |
| Negative: tiny slow edge drag | `Swipe 2 2050 60 2050 1200` | drawer stays closed |
| Negative: mid-screen rightward drag | `Swipe 500 1300 900 1300 280` | drawer stays closed |

Opening the drawer while editing must dismiss the keyboard and the native
cursor-handle popup; blur is handled in `MobileWorkspace` (`editorRef.blur()`
when `drawerOpen || gitOpen`). Drag gestures and system back handling live in
`AppDrawer.tsx` / `native-gesture`.

## Scenario checklist

Use this as the starting matrix for any md release or feature change. Add a
row with steps, observed assertion, screenshot name and pass/fail/not-verified.

### A. Fresh install and onboarding

- [ ] A1 Fresh install (`-Fresh`) → onboarding appears (no stale workspace),
      fonts loaded and centred text not clipped; screenshot.
- [ ] A2 `Create new vault` → dialog opens; blank name disables `Create vault`,
      `Cancel` and backdrop `Dismiss dialog` close it.
- [ ] A3 Create `my-vault` → workspace with Welcome note open in reading view;
      top bar title `Welcome`, sync status `3 unsynced` (or expected count),
      badge visible; screenshot.
- [ ] A4 Welcome note shows the current copy (`Open Source control to connect…`),
      rendered markdown, lists inline.
- [ ] A5 `Clone from URL` → empty URL keeps `Generate GitHub code` disabled;
      with a URL and placeholder OAuth id an error appears in the dialog;
      dismiss and cancel work.
- [ ] A6 Back handled cleanly on onboarding/dialogs (app does not crash).

### B. Workspace shell and top bar

- [ ] B1 Top bar layout: title, icon-only sync state, edit/read toggle, new
      note; 44 dp targets, no crowding/overlap (light + dark screenshots).
- [ ] B2 Sync icon states: green check `Synced` / amber upload + count badge
      `<N> unsynced` / red cross `Conflict`; label matches `Source control: …`.
- [ ] B3 Empty state (no note open): copy, file count, `New note` action.
- [ ] B4 Switch notes from drawer; title, mode and content update.
- [ ] B5 Drawer layout: brand, search, Files header, tree, footer vault name
      and status; vault name is not duplicated in the top bar.

### C. Notes: create, edit, persist

- [ ] C1 `New note` (top bar) creates `Untitled.md`, opens editor with
      `# Untitled`; title shows `Untitled`; unsynced count rises.
- [ ] C2 Type/append with `Type-Text`; `Reading view` renders the new text;
      `Edit note` returns to editor with content intact.
- [ ] C3 Create a second note → `Untitled 2.md`; open both from drawer.
- [ ] C4 Autosave: edit, switch to another note, switch back; edits are kept.
- [ ] C5 Persistence: force-stop + `Start-App -ClearLogs` → vault reopens
      (`my-vault`), notes and unsynced count survive.
- [ ] C6 Reinstall over (`Install-Apk -Path $apk -r`) preserves data.
- [ ] C7 Special characters (`& < > ' " ( )` etc.) typed via `Type-Text`
      arrive intact; non-ASCII requires seeded fixture (not `Type-Text`).
- [ ] C8 Empty note shows the empty-note hint in reading view.

### D. Reader and content

- [ ] D1 Markdown: headings, bold/italic, lists, task lists, blockquotes,
      inline code, fenced code, tables, horizontal rule; inspect screenshot.
- [ ] D2 Inline image `![](assets/...)` renders and keeps aspect ratio.
- [ ] D3 Obsidian embed `![[file.png]]` renders; missing embed/file shows
      `Image not found — …`.
- [ ] D4 Wiki-link to an existing note opens it; unresolved link shows
      `Note not found: …` with dismiss; external link opens browser.
- [ ] D5 Long note scrolls smoothly; reader padding and title spacing are
      correct at the end of the note.
- [ ] D6 Backlinks/notice UI if present in the current build (check
      `NoteReader`/`indexer` state before marking not verified).
- [ ] D7 Dark and light reading themes: contrast, code blocks, tables, links.

### E. Drawer search and tree

- [ ] E1 Type in `Search notes` → results appear; tapping opens the note and
      closes the drawer.
- [ ] E2 No-hit query offers `Create note <query>`; creating from search opens
      the new note.
- [ ] E3 `Clear search` restores the tree.
- [ ] E4 Folders expand/collapse (`Toggle folder <path>`,
      `Collapse folders`); nested notes open.
- [ ] E5 Folder management (new folder, rename/move, delete) — **not
      implemented yet**; do not mark verified until the feature exists.

### F. Gestures, overlays and keyboard

- [ ] F1 Edge pull at bottom-left opens drawer interactively (see Gestures).
- [ ] F2 Mid-height pull starting inside the edge opens drawer.
- [ ] F3 Drag panel/scrim left closes drawer; settle state is fully closed.
- [ ] F4 Scrim tap (`Close drawer`) closes drawer.
- [ ] F5 System back gesture closes drawer, app stays foreground.
- [ ] F6 System back gesture closes Source control modal, app stays foreground.
- [ ] F7 Opening drawer/panel while editing dismisses the keyboard and no
      cursor handle floats over the drawer.
- [ ] F8 Negative gestures: tiny slow edge drag and mid-screen drag do nothing.
- [ ] F9 Taps on drawer rows still work (gesture handlers do not swallow taps).
- [ ] F10 `New note`/`Edit note`/`Reading view`/sync buttons all respond at
      their measured targets (no dead zones after top-bar changes).

### G. Source control

- [ ] G1 Open from top-bar sync icon and from drawer footer (`Sync: …`).
- [ ] G2 Local-only state: `no remote`, `No remote yet…`, changed notes list,
      `Commit & Push (N)` count matches changes.
- [ ] G3 Commit on a local-only vault: succeeds locally or reports a clear
      error; working tree/state updates truthfully (verify before release).
- [ ] G4 Branch: `New branch` → enter name → `Create branch`; branch appears and
      becomes current; switching branches (`Switch to branch <name>`) works;
      empty branch name cannot be submitted.
- [ ] G5 `Fetch` / pull with no network (airplane mode) → readable error
      banner, `Dismiss error` clears it; recover after restoring network.
- [ ] G6 Open changed note from the panel → closes panel and loads note.
- [ ] G7 Real remote push/pull after cloning requires a real OAuth client id
      (see Known gaps); fixture/remote testing only with a debug build and a
      prepared repository.
- [ ] G8 Conflict: red `Conflict` state, `Resolve conflicted notes before
      pushing.`, `Abort rebase or merge`; resolver choices update the note.
      (UI path still needs an end-to-end device run — mark not verified until
      exercised.)

### H. System states and lifecycle

- [ ] H1 Dark mode toggle while app is running (`Set-DarkMode $true`/`$false`):
      workspace, drawer, Source control, dialogs, onboarding all legible.
- [ ] H2 Font scale 1.3 (`Set-FontScale 1.3`, relaunch, restore `1.0`): no
      clipped onboarding/top-bar/drawer text; controls still reachable.
- [ ] H3 Background → foreground (`KEYCODE_HOME`, relaunch from recents or
      `Start-App` without clear) keeps state.
- [ ] H4 Orientation is locked portrait (rotate emulator; layout does not
      break).
- [ ] H5 Fresh vs upgrade install: `-Fresh` returns to onboarding; `-r` keeps
      the vault and opens the workspace.
- [ ] H6 Launch time and no crash (`Get-CrashLog` empty) on cold start.

### I. Release artifact (pipeline) verification

- [ ] I1 Release workflow run for the tag is green (build + publish).
- [ ] I2 `gh release view` shows expected assets; `.sha256` matches the
      downloaded APK and release notes show the real hash.
- [ ] I3 Install the downloaded APK (`-Fresh`), launch, onboarding renders.
- [ ] I4 Smoke: create vault → top bar/title/badge → open drawer (button and
      edge swipe) → create/edit note → reading view → Source control opens and
      closes with back gesture → `Get-CrashLog` empty.
- [ ] I5 Screenshot of the release build workspace and drawer for the record.
- [ ] I6 Report release URL, run id, commit, tag, asset size and sha256.

## Known gaps and limitations (as of `v0.1.0-alpha.2`)

- **Folder management is not implemented.** Folders render in the tree when
  files exist under them (and search/reader work), but there is no UI to create,
  rename, move or delete folders or notes.
- **Only `my-vault` reopens on relaunch.** Root checks `my-vault/.git`
  specifically; a vault created with another name works for that session but
  is not auto-opened after a force-stop. Use `my-vault` in persistence tests.
- **No attach-remote UI on mobile.** Local-only vaults cannot be linked to a
  remote from Source control; remote features require cloning, and the GitHub
  device flow needs a real `GITHUB_CLIENT_ID` (currently a placeholder).
- **Conflict resolver E2E** is covered by core unit tests but has not been
  driven end-to-end on the device here.
- **Release signing** uses the template debug keystore; fine for alpha
  sideloads, not for store upload. Release builds are not debuggable.
- **iOS** is still a template; **desktop** bundles are not part of the release.
- **Portrait only**, no tablet-specific layout.
