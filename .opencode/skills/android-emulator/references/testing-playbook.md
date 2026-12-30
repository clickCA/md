# Android product testing playbook

This is the general method behind the `android-emulator` skill. It applies to
any Android app; product-specific facts (package, labels, coordinates, flows)
belong in an app profile such as `md-scenarios.md`.

The goal is not "launch the app and take a screenshot". The goal is to **see
the exact product in every scenario a user can reach**, decide whether each
result matches the spec, and leave evidence that someone else can check.

## 1. Build the scenario matrix first

Write the list before installing anything. Cover the product along two axes:
**what the user can do** (screens, actions, navigation) and **what state the
app/device can be in** (first run, empty, populated, broken, offline, themed,
relaunched, upgraded, release build).

### 1.1 First run, onboarding and permissions

- Fresh install (`Install-Apk -Fresh`, or `adb shell pm clear <pkg>`) shows the
  onboarding/welcome screen, not a stale workspace or crash.
- Every onboarding option works: primary create flow, secondary flow (e.g.
  clone/import/sign-in), dialogs open and dismiss (button, backdrop, back).
- Form validation: empty input disabled or shows an error, whitespace-only,
  duplicate name, very long name, characters that are unsafe in paths
  (`../`, `/`, `\`, `:`, emoji/non-ASCII), leading/trailing spaces.
- Submit with the keyboard action as well as the button.
- Permission prompts (camera, notifications, files) appear at a sensible moment
  and denial leaves the app usable, not stuck.
- **Visual:** branding, copy wrapping/centring, icon set, button contrast,
  nothing clipped or overlapped (inspect the screenshot at full size).

### 1.2 Empty, loading and error states

- Empty vault/list: helpful copy and a visible call to action, not a blank
  screen.
- No item selected: placeholder explains what to do and shows real counts.
- Slow operations: some progress/disabled state; buttons do not double-submit;
  the UI stays responsive. (Throttle network if needed; inspect with
  `adb shell dumpsys` or just repeat immediately after a tap.)
- Failure states: error banner/dialog is readable, dismissible and specific
  (not an endless spinner). Error copy is user-facing.

### 1.3 Core CRUD and data integrity

For each entity (note, folder, item, account…):

- **Create** — entry point(s), default name/content, lands in the expected
  place (and opens in the expected mode, e.g. a new note opens in the editor).
- **Read** — list/tree ordering, selection highlight, detail screen renders the
  saved data, not stale data.
- **Update** — edit, autosave/save, switch away and back, state persists.
- **Rename / move** — entry point is discoverable, old name disappears, links
  or references stay intact, collisions handled.
- **Delete** — confirmation (if destructive), item and child items removed,
  selection falls back cleanly instead of showing a ghost.
- **Persistence** — `Start-App` (force-stop + relaunch), and background/foreground
  resume; data survives. Also test reinstall-over (`adb install -r`, keeps data)
  versus fresh install (wipes data).
- **Files on disk** (debug builds only, via `run-as`): the saved file content
  and path match what the UI claims. Release builds cannot use `run-as`; rely on
  UI + relaunch.

### 1.4 Navigation, Gestures, overlays and keyboard

- Every entry point opens the right destination; back returns to the right
  place; the app does not exit when the user expected to close an overlay.
- **Buttons and taps:** every visible action does something; disabled states
  are actually disabled.
- **Gestures:** custom gestures work from the intended start zone, do not
  trigger accidentally (slow/short drags, mid-screen drags, taps, scrolling),
  work while the keyboard is open if relevant, and settle open/closed (no
  half-open stuck state). Negative cases matter as much as positive ones.
- **System back gesture / back button:** closes drawers, sheets and modals
  without leaving the app; check `Get-ForegroundPackage` is still the app.
- **Overlays:** scrim tap closes; tapping inside the panel does not; scroll
  inside a panel does not close it.
- **Keyboard:** does not cover the focused input or the primary action; opening
  a drawer/overlay dismisses the keyboard; no floating cursor-handle/selection
  popup stuck above another layer.
- **Scroll and long content:** long lists/notes scroll to the end, sticky
  headers do not overlap content, pull-to-refresh (if any) does not fire
  accidentally.

### 1.5 Feature-specific passes

Run a full pass for each major product capability. For md that is reading
(markdown + images + wiki-links + backlinks), search, source control and
conflict resolution; the md checklist is in `md-scenarios.md`. General rules:

- Exercise the feature through its real UI, from the entry point a normal user
  would use, not only via seeded files.
- Test the primary content variants (e.g. for a reader: headings, paragraphs,
  bold/italic, lists, task lists, code blocks, tables, links, images, embeds,
  missing/broken embeds) and confirm the rendered frame visually.
- Test the feature's failure path (missing file, offline, invalid input, auth
  failure) and confirm the error is visible and recoverable.
- After the feature changes state, force-stop and relaunch to confirm
  persistence, and check side effects on the rest of the app (counts, lists,
  badges, navigation).

### 1.6 Device and system states

- **Dark and light theme** (`Set-DarkMode $true`, then `$false`): switch while
  the app is running; verify all surfaces (top bar, drawer, dialogs, cards,
  errors, empty states) are legible. Screenshot both.
- **Larger font / display size** (`Set-FontScale 1.3`, restart the app, restore
  `1.0`): labels wrap instead of clipping; critical controls stay reachable.
- **Orientation** if the app supports anything other than portrait (md is
  portrait-only): rotate and confirm state survives.
- **Lifecycle:** background → foreground, lock/unlock, kill from recents →
  relaunch, long-idle resume.
- **Offline** (`Set-AirplaneMode $true`, restore `$false`): git/sync/network
  features fail with a visible message, local editing still works, recovery
  works after restoring the network. Confirm the setting actually toggled and
  restore it.
- **Network variance** (optional): slow or flaky connections should surface
  progress and timeouts, not freeze silently.
- **Language/locale** (if localized): at least one non-default locale or long
  pseudo-translation does not clip buttons.

### 1.7 Release artifact parity

At least once per release:

1. Download the published asset (not the local Gradle output).
2. Verify its checksum against the published `.sha256`/release notes.
3. Install that APK (`Install-Apk -Fresh` for onboarding, then `-r` over it for
   upgrade behavior if relevant).
4. Smoke-test: cold launch time, onboarding or existing workspace, top bar,
   core create/edit/persist loop, custom gestures, overlays, no crash log.

A local build passing does not prove the pipeline artifact behaves the same.

## 2. Evidence standard

Every scenario row ends as **Pass**, **Fail**, or **Not verified**.

- **Behavioural claims** need a UI-tree assertion or a foreground/log check
  (`Wait-Text`, `Wait-No-Text`, `Has-Text`, `Get-ForegroundPackage`,
  `Get-CrashLog` empty).
- **Visual claims** (layout, icons, spacing, clipping, colour, badges,
  alignment, dark mode) need a screenshot you actually opened and inspected.
  UI XML says nothing about whether an icon is right or text is clipped.
- **Crashes/warnings** need `Get-CrashLog` (and `Get-RnLog` for RN apps).
- **Not verified** is a valid, honest result. Say why (blocked by missing OAuth
  client, feature not implemented, needs a second device, etc.) instead of
  implying it was tested.

Keep artifacts named with a sequence and scenario: `01-onboarding`,
`02-created-vault`, `03-drawer-open`. Report the path so the user can open the
same frame.

### Bug report format (inside the evidence table or below it)

```
Scenario: <name>
Environment: <AVD/device, Android version, build sha/tag, theme, font scale>
Steps: 1. … 2. … 3. …
Expected: <what the user should see>
Actual: <what happened, with the UI text/value observed>
Evidence: <screenshot path>, <log excerpt>
Retries: <did a retry with 500–800 ms settle reproduce it?>
```

## 3. Driving techniques

### Read the UI tree, don't guess

`Show-Ui` lists every node with text or content-desc and `[x1,y1][x2,y2]`
bounds. Use labels first: `Tap-Text 'Open drawer'`, `Has-Text 'Add vault'`.
When several nodes share a label (e.g. "New note" in the top bar, drawer and
empty state), tap explicit coordinates from `Show-Ui` or choose a unique label
(`Source control:`, `Open note Projects/Alpha.md`).

A `Button` node with a `content-desc` is the accessible name; React Native
`Text` appears as `text`. Nodes without either cannot be asserted by
`Has-Text` — use coordinates plus a screenshot in that case.

### Taps and transitions

- `Tap-Text` retries for up to 3 s, but a tap issued during an animation can be
  swallowed. If nothing changed, wait 500–800 ms and tap again or use
  `Tap-Point`.
- Prefer `Wait-Text` for the expected next state before the next action.
- On long lists, scroll with `Swipe x y1 x y2 300` (finger moves up to scroll
  down); verify the target label appears before tapping.

### Text input

```powershell
Tap-Text 'Vault name'      # or Tap-Point with the field bounds
Clear-FocusedText -Chars 30
Type-Text 'my-vault'       # ASCII; spaces become %s automatically
Key-Event KEYCODE_ENTER    # only if the field submits on Enter
Press-Back                 # closes the keyboard first, then navigates
```

`adb shell input text` cannot type non-ASCII characters (Thai, emoji, CJK) or
reliably inject multi-line text. Test those through seeded fixture files (debug
builds via `run-as`) or clipboard-based dev builds rather than assuming
`Type-Text` covered them.

`Press-Back` with the keyboard open only closes the keyboard on most screens;
do not assume it dismissed a dialog.

### Gestures

`adb shell input swipe x1 y1 x2 y2 durationMs` is a linear drag. Duration
matters: 250–300 ms reads as a user flick; 1000 ms+ may be treated as a slow
drag or ignored by gesture recognizers. For drag-to-open/close panels, check
both directions and the settle state after the swipe ends.

For system gesture navigation (`navigation_mode=2`), edge swipes from the very
left/right 20–30 px are intercepted by the OS unless the app excludes that
region (md does so on Android via its `native-gesture` module). Test edge
swipes and swipes starting slightly inside the edge separately.

### Screen recording (optional)

For animation/gesture bugs where a still frame is not enough:

```powershell
Invoke-Adb shell screenrecord --time-limit 10 /sdcard/flow.mp4
# perform the steps, then:
Invoke-Adb pull /sdcard/flow.mp4 "$env:TEMP\opencode\android-test\flow.mp4"
```

### Files and state on device

- App-private files: `Invoke-Adb shell run-as <pkg> ls -la files/...` — **debug
  builds only**. A release build prints `run-as: package not debuggable`.
- Clear app data: `Invoke-Adb shell pm clear <pkg>` (same effect as
  uninstall + install without redownloading the APK).
- Grant/revoke permissions: `Invoke-Adb shell pm grant|revoke <pkg> <perm>`.
- Device settings that affect tests: dark mode (`cmd uimode night yes|no`),
  font scale (`settings put system font_scale 1.3`), airplane mode
  (`cmd connectivity airplane-mode enable|disable`). Restore each after use.

## 4. Flaky harness versus real bug

Retry a failed step once after a short settle before calling it a bug. These
are harness problems, not product defects:

- `uiautomator dump failed` or stale XML while animating → wait and re-dump
  (the helpers already retry; don't reuse an old variable).
- A tap on a node that just appeared, or during a drawer animation, is dropped
  → retry after 500–800 ms or tap coordinates.
- Emulator boots with adb `offline` after snapshot restore → cold boot
  (`-no-snapshot-load`).
- `adb install` fails with `INSTALL_FAILED_UPDATE_INCOMPATIBLE` → different
  signing key; uninstall first (`-Fresh`).

A failure that reproduces twice with clean logs and a stable screenshot is a
product bug: capture the evidence and report it.

## 5. App profile template

Create `references/<app>-scenarios.md` (or a project-local `docs/` file) with:

```markdown
# <App> test profile

## Identity
- Package / launcher activity:
- AVD + resolution + navigation mode:
- Artifact sources: local build command; release workflow/tag/asset names
- Signing/debuggability notes:

## Seeding and state reset
- Fresh onboarding: <commands>
- Create/seeded fixture data: <commands, privacy constraints>
- Persistence checks: <commands>

## Screen map and selectors
For each screen/overlay: accessible labels, unique visible text, known
ambiguous labels, dialogs and validation messages.

## Coordinates (only for the named AVD)
| Control | x,y | Notes |
...

## Gestures
| Gesture | Command | Expected |
...

## Scenario checklist
- [ ] A. … (steps, assertion, screenshot, result)
...

## Known gaps / limitations
- Features not implemented yet
- Paths that cannot be tested yet and why
```

Keep the label list derived from the code's `accessibilityLabel`,
`placeholder` and visible strings, then confirm it with `Show-Ui` on a real
build — dynamic labels (counts, status) change with state.
