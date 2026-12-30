---
name: android-emulator
description: Use when testing a real Android app or APK end to end on an emulator — checking what the product actually does in every user scenario, reproducing bugs on device, verifying UI/UX, gestures, themes and release artifacts. Installs the exact build, drives the UI with adb, asserts from the accessibility tree, captures and inspects screenshots and checks logcat. Works for any Android app; includes a profile for the md app.
---

# Android Emulator Testing

Prove what the product does, not just that it compiles. Every scenario is run
on a real Android emulator and evidenced by an accessibility-tree assertion, an
inspected screenshot when the claim is visual, and a clean logcat.

## Quick start

PowerShell 7 (Windows). Dot-source the helper script once per shell:

```powershell
. .\.opencode\skills\android-emulator\scripts\android-emulator.ps1
```

(When the skill is loaded from its global copy at
`~/.config/opencode/skills/android-emulator`, dot-source
`<that directory>\scripts\android-emulator.ps1` and pass
`-RepoRoot C:\Users\chana\Desktop\md` for md builds.)

For another app or AVD, pass parameters once:

```powershell
. .\.opencode\skills\android-emulator\scripts\android-emulator.ps1 -Package com.example.app -Avd Pixel_9 -RepoRoot C:\path\to\repo
```

Or set `MD_ANDROID_SERIAL`, `MD_ANDROID_AVD`, `MD_ANDROID_PACKAGE`, `MD_REPO_ROOT`.
`RepoRoot` is auto-detected by walking up from the current directory.

```powershell
$apk = Build-AndroidApk                                # release, arm64-v8a + x86_64, JS bundled
Start-Emulator                                         # cold boot, waits for sys.boot_completed
Install-Apk -Path $apk -Fresh                          # -Fresh wipes app data (onboarding)
Start-App -ClearLogs
if (-not (Wait-Text 'Open drawer')) { throw 'App did not reach the workspace' }
$shot = Shot '01-home'                                 # open $shot with the read tool
Swipe 2 2050 520 2050 280                              # left-edge pull -> drawer opens
Wait-Text 'Close drawer'
Get-CrashLog
Stop-AndroidTestSession -Force
```

## Workflow

Follow these steps in order for every testing task.

### 1. Plan the scenario matrix before touching the device

List every user-visible scenario and edge case, not just the happy path. Read
the app profile first: for **md** that is `references/md-scenarios.md`. For any
other product create a profile from the template in
`references/testing-playbook.md`. The playbook also has the full coverage
checklist (onboarding, empty states, CRUD, navigation/gestures, overlays,
keyboard, persistence, errors/offline, themes/font scale, release artifact).

### 2. Pick the exact artifact under test

- **Release verification**: test what the pipeline produced, not a local build.
  Download the released asset, verify its `.sha256`, install that file. For md:
  `gh release download <tag> -R clickCA/md --pattern "*.apk*" --dir <dir>`.
- **Day-to-day iteration**: `Build-AndroidApk` (release APK with bundled JS, no
  Metro server needed). Use `-Mode Debug` only when you need `run-as` access to
  app-private files.
- Record the artifact identity (commit, tag, file, sha256, size) with the
  evidence so results cannot be attributed to the wrong build.

### 3. Boot, install, launch

```powershell
Start-Emulator
Install-Apk -Path $apk -Fresh          # first-run/onboarding scenarios
Start-App -ClearLogs                   # or without -ClearLogs to keep existing data
Wait-Text 'Open drawer'
```

### 4. Run each scenario: act, assert, see, log

- **Act** through accessible labels: `Tap-Text 'Open drawer'`. Use
  `Show-Ui` to discover names and bounds. Fall back to `Tap-Point` coordinates
  only when labels are ambiguous or unreliable; use `Swipe`, `Type-Text`,
  `Key-Event` / `Press-Back` for input.
- **Assert** observable state: `Wait-Text`, `Wait-No-Text`, `Has-Text`,
  `Show-Ui`, `Get-ForegroundPackage`.
- **See it**: `Shot 'NN-name'` and open the PNG with the `read` tool so you
  actually look at the frame. UI XML cannot show icons, spacing, clipping,
  colour, overlap, badges or unloaded fonts.
- **Log it**: `Get-CrashLog` after every risky step and at the end;
  `Get-RnLog` for React Native warnings/errors.
- **Persistence**: `Start-App -ClearLogs` again (keeps data) and re-assert.
- When a step fails, retry once after 500–800 ms (animations drop taps and
  dumps). If it fails again, treat it as a product bug and capture evidence.

### 5. Record evidence

Keep a table as you go; never rely on memory:

| # | Scenario | Steps | Expected | Assertion / observation | Screenshot | Result |
|---|---|---|---|---|---|---|

A scenario is **verified** only when it was executed on the device and both the
behavioural assertion and (where visual) the inspected screenshot agree. Mark
everything else as **not verified** and say why.

### 6. Clean up

```powershell
Stop-AndroidTestSession -Force   # emulator, java/gradle daemons, adb server
```

Also stop any Metro/dev server and remove temporary files you created.

## Helper reference

| Helper | Purpose |
|---|---|
| `Invoke-Adb <args...>` | Raw `adb -s <Serial> ...` for the selected device |
| `Get-DeviceInfo` | Model, Android version, API, screen size/density, nav mode |
| `Start-Emulator [-UseSnapshot]` / `Stop-Emulator` | Boot (cold by default) / stop the AVD |
| `Stop-AndroidTestSession [-Force]` | Emulator + Java daemons + adb server |
| `Build-AndroidApk [-Mode Release\|Debug] [-Abis ...] [-Prebuild]` | Gradle build, returns APK path |
| `Install-Apk -Path <apk> [-Fresh]` | `adb install -r`; `-Fresh` uninstalls first |
| `Start-App [-ClearLogs]` / `Stop-App` | Force-stop + launch / force-stop |
| `Show-Ui` | Print every text/content-desc node with bounds |
| `Find-UiNode -Text <t> [-Exact]` | First matching UI node |
| `Has-Text` / `Wait-Text` / `Wait-No-Text` | UI-tree assertions with timeouts |
| `Tap-Text <t> [-Exact] [-WaitSec 3]` / `Tap-Point x y` | Tap by label or coordinate |
| `Type-Text <text>` / `Clear-FocusedText [-Chars 40]` | ASCII input / delete before cursor |
| `Swipe x1 y1 x2 y2 [ms]` | Gesture (`adb input swipe`) |
| `Key-Event <KEYCODE_*>` / `Press-Back` | Hardware keys / back |
| `Shot <name>` | Screenshot pulled to `<WorkDir>\shots\<name>.png` |
| `Get-CrashLog` / `Get-RnLog` / `Clear-Logs` | AndroidRuntime crashes / JS logs / clear |
| `Get-ForegroundPackage` | Package of the resumed activity |
| `Set-DarkMode $true\|$false` | System dark theme |
| `Set-AirplaneMode $true\|$false` | Offline simulation on/off |
| `Set-FontScale 1.3` (restore `1.0`) | Accessibility font size |

`<WorkDir>` defaults to `%TEMP%\opencode\android-test` (`shots\`, `logs\`).

## Rules that prevent false results

- **Cold boot by default.** Restored emulator snapshots can leave adb stuck
  `offline`; `Start-Emulator` uses `-no-snapshot-load`. If it still hangs, kill
  `qemu-system-x86_64`/`emulator`, restart adb, boot again.
- **`uiautomator dump` fails while the UI animates.** The helpers retry and
  never return stale XML. After a tap that triggers animation or navigation,
  wait for the next label before asserting.
- **Label taps right after transitions can be dropped.** `Tap-Text` polls for
  the node, but if a tap had no effect, tap the explicit coordinates from
  `Show-Ui`.
- **`adb shell input text` is ASCII only.** Spaces become `%s`; `Type-Text`
  escapes shell metacharacters. Non-ASCII/IME text needs a different injection
  method. Tap the field first.
- **Release builds are not debuggable.** `run-as` fails on the release APK.
  Published md releases are signed with md's private release key (kept in
  GitHub Actions secrets), while local `Build-AndroidApk -Mode Release` test
  builds use the public debug key unless `ANDROID_KEYSTORE_FILE` is set. A
  local release APK therefore cannot update-install over a pipeline APK — use
  `Install-Apk -Fresh` when switching between them. Use a debug build for
  reading app-private files, or seed state through the UI.
- **Check native crashes, not only JS logs:** `Get-CrashLog`.
- **Test the pipeline-generated release at least once.** CI environments differ
  from local builds; a local green build does not prove the published asset.
- **Screenshots are evidence only after you look at them.** A PNG on disk proves
  nothing until it has been opened and judged (clipping, alignment, contrast,
  wrong icon, floating keyboard/cursor, clipped fonts).
- **Never expose private data.** Do not print or screenshot personal vault
  contents, tokens or recovery codes while testing. Use fresh or fixture data.
- **Restore device state.** After airplane mode, dark mode, font scale or
  display-size tests, put settings back and re-assert.
- **Input coordinates are AVD-specific.** The coordinates in
  `references/md-scenarios.md` assume Pixel_9 at 1080×2424; measure with
  `Show-Ui` on other devices.

## Files

- `scripts/android-emulator.ps1` — all helpers above (dot-source it).
- `references/testing-playbook.md` — general scenario matrix, evidence rules,
  driving techniques, bug-report format and the app-profile template.
- `references/md-scenarios.md` — md app profile: build/artifact sources,
  screens, accessible labels, coordinates, gestures, scenario checklist and
  known gaps.

Keep the md profile current when screens, labels or coordinates change.
