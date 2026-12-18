# md-mobile — Expo host

React Native host for `md` on Expo SDK 58 / React Native 0.88, built with
Continuous Native Generation: the `android/` and `ios/` folders are
**generated, never committed** (see `.gitignore`). The product app shell
(#141) is the home route: native drawer, system-back overlay stack,
safe areas, system theme. The vault manager (#143) sits on top of it:
first launch shows the welcome screen (create / clone / pick), vaults
live in the app sandbox (`vaults_home` = `<filesDir>/vaults`, via the
vault-ffi module's `sandboxDir()`), credentials live only in
SecureStore and are passed per engine call, and the last vault
reopens on launch. The engine-bridge spike screen stays reachable at
`/dev`.

## Dev-client workflow

Expo Go cannot run this app (later issues add a custom native module and a
Rust `.so`), so development uses an Expo **dev client**: a debug build that
contains the native code and loads the JS bundle from the Metro server.

```sh
make android-emulator   # boot the AVD (once)
make mobile-app         # expo prebuild + Gradle assembleDebug -> debug APK
make mobile-run         # install + launch on the first connected device
make mobile-dev         # Metro dev server for the dev client (expo start --dev-client)
make test-mobile        # jest-expo smoke test
```

Daily loop: `make mobile-dev`, then open the app on the emulator/device —
it connects to Metro and hot-reloads. After changing native code or
`app.config.ts`/plugins, rerun `make mobile-app` (prebuild regenerates
`android/`) and reinstall.

Builds need JDK 17 and the Android SDK from `~/Android/env.sh` (the make
targets source it when present). `make check` runs the jest-expo smoke test
via `make test-mobile`. Emulator setup, ports and troubleshooting:
`docs/RUNNING.md` §4. CI (`.github/workflows/mobile-ci.yml`) builds the
APK; agent sessions rely on that gate instead of building it locally.

## Maestro e2e (`make mobile-e2e`)

Black-box device tests live in `e2e/` and drive the installed debug APK
with [Maestro](https://docs.maestro.dev) over the React Native
accessibility tree (the 2026-12-07 WebView harness needed CDP because
the old shell exposed one opaque WebView node; the native shell is
visible to Maestro again):

```sh
make android-emulator   # boot the AVD (once)
make mobile-e2e         # build + install + run every flow in e2e/
```

`make mobile-e2e` owns the whole loop. Because the debug APK is a dev
client, it also starts Metro on `:8081`, `adb reverse`s that port from
the device/emulator, warms the JS bundle transform, and tears both down
on exit; Maestro itself (installed by its CLI when missing) is the only
driver. The same target runs in CI (the `Mobile e2e` job in
`.github/workflows/mobile-ci.yml`, API 35 `google_apis` x86_64 emulator;
Maestro artifacts upload on failure).

Flows:

- `01-cold-start.yaml` — `launchApp` with `clearState`, connect the dev
  client to Metro (the flows type the URL into the dev launcher — a
  deep link does not auto-connect on SDK 58), then the shell
  (`No vault open yet`) must appear within the asserted cold-start
  budget, enforced by `extendedWaitUntil` timing out at that budget.
  The #129 spike proposed ≤ 2 s cold start on a mid-range device, but
  its ADR budget headings were never filled in, and that number is a
  device/release-build target: this harness asserts the budget a debug
  dev-client build can actually meet on an emulator (JS fetched from
  Metro, no Hermes bytecode) — **20 s** from connecting to the shell
  (the make target pre-warms the bundle transform via the manifest's
  `launchAsset` URL, so this measures launch, not first transform). To
  verify the gate bites, lower `timeout` in the flow below the real
  startup time and watch the flow fail.
- `02-drawer-back.yaml` — swipe from the left edge opens the drawer,
  system back (`pressKey: back`, i.e. KEYCODE_BACK /
  `adb shell input keyevent 4`) closes it, and the app is still in the
  foreground on the shell. Disabling the overlay back handling makes
  this flow fail.
- `helpers/disk-assert.sh` — shell-side assertions for later flows: a
  Maestro flow cannot run `adb`, so a flow that writes to the vault
  pairs its Maestro run with this helper, e.g.
  `e2e/helpers/disk-assert.sh contains files/vaults/md/notes/hello.md "# Hello"`
  (`exists` / `contains` / `cat` against the sandbox via
  `adb shell run-as com.clickca.md`; debug APKs are debuggable).

## Background sync

Opt-in periodic sync via WorkManager (`expo-background-task`, Android) with a
15-minute minimum interval. The task reopens the last vault, reads credentials
from SecureStore per run, calls `vault_sync`, and records the outcome
(`md.backgroundSync.lastRun`) for the background-sync section of the Sync
panel (opt-in toggle, registration and OS-restriction state). Android
schedules it inexactly: Doze, battery saver and background-data limits can
delay it for hours or skip it, and the panel only reports runs that actually
happened (see `docs/adr/2026-12-16-mobile-background-sync.md`).

On a debug device, observe or force the job:

```sh
make android-log                                  # watch [md-background-sync] lines
adb shell dumpsys jobscheduler | grep com.clickca.md
adb shell cmd jobscheduler run -f com.clickca.md <jobId>
```

## Layout

- `app.config.ts` — Expo config: name `md`, `android.package`
  `com.clickca.md`, edge-to-edge, `minSdkVersion` 24 via
  `expo-build-properties`.
- `app/_layout.tsx` — root shell: gesture-handler root, `ThemeProvider`,
  safe-area provider, `ShareIntentProvider`, overlay-stack provider, router
  stack, themed status bar. `ShareIntentBridge` stages a received share in
  the pending store and opens the capture sheet. Edge-to-edge is the SDK 58
  default; surfaces compensate with `useSafeAreaInsets`.
- `app/index.tsx` — product home: boots through the vault manager
  (probe last vault → workspace, else welcome), then the #141 shell
  (safe-area header, drawer with the vault switcher, file tree and
  search #144/#146, placeholder main surface).
  Registers the `@md/shared` transport + host
  (`src/lib/sharedHost.ts`) before mounting `useVault`.
- `src/vault/` — vault-manager screens (#143), RN mirrors of `@md/ui`'s
  `Welcome.tsx` / `dialogs/{VaultsDialog,AddVaultDialog,CredentialsDialog}.tsx`:
  `Welcome`, `VaultsDialog`, `AddVaultDialog` (create/clone tabs),
  `CredentialsDialog`, plus `useVaultManager` (boot/create/clone-auth/
  adopt state machine) and `DialogShell` (modal sheet registered with
  the overlay stack for system back). There is no folder-picker
  `VaultSetupDialog` analogue on mobile — the create tab (name +
  optional remote, `vault_make` under the sandbox) covers it.
- `src/lib/vaultManager.ts` — dispatcher ops over the stateless
  adapter with the mobile argument shapes (`vaults_home {baseDir}`,
  `vault_list {home}`, `vault_clone {home,url,name?,credentials?}`,
  `vault_make`, `vault_probe`, `note_list {dir}`,
  `search_notes {dir,query}`); last-vault persistence
  (`md.lastVault` in SecureStore) and probe-gated reopen.
- `src/notes/` — drawer file tree (#144: `NoteList` over
  `flattenNoteTree`/`useNoteList`) and full-text search (#146:
  `useNoteSearch` debounces (180 ms) `search_notes` → `SearchResults`
  grouped by path with highlighted snippets; a tap opens `/note` with
  `path` + `line`, which the reader (#145) consumes as `targetLine`
  for its initial scroll chunk).
- `src/palette/` + the header command button — command palette (#147):
  fuzzy-filtered mobile command set grouped into navigation / note
  actions / vault actions, note results from the same debounced
  `search_notes` hook as the drawer search, keyboard-safe bottom sheet
  registered with the overlay stack. It only lists commands whose
  target exists on this base (drawer search, vaults, history,
  new/daily note, refresh, sync now); git, settings and the sync panel
  join when their screens land (#148/#149/#154).
- `app/history.tsx` + `src/history/` — history screen (#150): note and
  vault scopes over `note_history`/`vault_history`, a revision diffed
  against the current note with native diff rows (shared `@md/shared`
  diff), and confirmed `note_restore`/`vault_restore` (the engine's
  `stale` guard against unsaved edits surfaces inline — sync first).
- `app/settings.tsx` + `src/settings/` — settings screen (#154):
  appearance (system/light/dark persisted and fed to `ThemeProvider`'s
  `schemeOverride`), reading typography (text/code size applied to the
  note reader immediately), and vault settings (folder, remote, and the
  selective-sync toggle dispatched as `vault_set_sync_excluded
{dir, on}` with the returned `Status` driving the switch).
  `preferences.ts` holds the persisted shape (`md.settings.v1` in
  SecureStore, healing parse) and the settings reducer;
  `PreferencesProvider` loads once at startup and saves after every
  edit.
- `app/git.tsx` + `src/git/` — source-control panel (#149), the RN mirror
  of `@md/ui`'s `GitPanel` branches/remotes sections: current branch,
  head and relation from `git_state_cmd`, branch list/create/switch
  (`git_branches`, `git_branch_create`, `git_branch_switch`; a dirty tree
  warns natively before the engine refuses), and remote
  list/add/remove/rename/set-primary (`git_remotes`, `git_remote_*`, with
  native `Alert` confirmation for removal).
- `app/dev.tsx` — engine-bridge dev screen (#126) kept reachable for
  debugging the vault-ffi module and native integrations.
- `e2e/` — Maestro flows (`make mobile-e2e`, see above) plus the
  `helpers/disk-assert.sh` sandbox-assertion helper for later flows.
- `src/shell/AppDrawer.tsx` + `drawerMath.ts` — native drawer
  (gesture-handler + Reanimated): left 28px edge pull, 1:1 drag with
  rubber-banding past both edges, snap by release velocity then
  position, ~2%-overshoot open spring / near-critical close (ported
  from `@md/shared`'s `spring.ts`), vertical scrolling inside the panel
  stays native, haptic tick on settle (`expo-haptics`).
- `src/shell/overlayStack.ts` + `OverlayStackProvider.tsx` — system
  back handling: every overlay registers while open
  (`useRegisterOverlay`); the provider's single `BackHandler` pops the
  topmost overlay and only lets the press leave the app when nothing
  is open. Replaces the webview-era `useBackClose` history trick.
- `src/theme/ThemeProvider.tsx` — light/dark from `useColorScheme` (or
  the persisted system/light/dark override from settings, #154), resolved
  synchronously per render (NativeWind vars + root background in the same
  frame, no flash); status-bar icons follow the resolved scheme.
- `src/theme/fonts.ts` + `useAppFonts.ts` — the design system's type
  families (`@md/ui`'s `--font-sans`/`--font-mono`): Inter for UI text and
  JetBrains Mono for code, loaded at the root with `expo-font` +
  `@expo-google-fonts`. `tailwind.config.js` exposes them as
  `font-ui*`/`font-code*` families and mirrors the `--radius` scale from
  `theme.css`.
- `app/note.tsx` + `src/reader/` — note reader (#145): `note_read` rendered
  natively with `@ronradtke/react-native-markdown-display` (light/dark from
  the theme scheme, fenced code via the library's Prism colours), tappable
  `[[wikilinks]]` and relative links resolved against `note_list` and pushed
  as new `/note` routes (system back returns), external links handed to the
  OS, vault images resolved via `read_file_bytes` and tapped through to the
  image viewer (#151, below). Note text is selectable
  (`textcomponent`); header/panel chrome is not (2026-12-08 rules). The header
  shows the path plus clean/modified/untracked state from `note_base`. The
  links panel lists `broken_links` on demand; tapping a row reopens its
  source note at the chunk containing the line. Long notes are split into
  ≤250-line chunks at blank-line/fence boundaries and virtualized with
  FlashList, so a 10k-line note never renders as one Markdown tree at once.
- `app/image.tsx` + `src/image/` — image viewer (#151): `expo-image` fed by
  `read_file_bytes` data URLs (vault-relative paths normalized in
  `imagePaths.ts`, shared with the reader; missing/path-escaping images show
  a placeholder), gesture-handler pinch/pan, double-tap zoom, and
  swipe-to-close at fit scale (`zoomMath.ts` holds the pure transform maths).
  The viewer registers with the overlay stack, so system back closes it
  first. Insert image (`insertImage.ts`): `expo-image-picker` →
  `save_image` → a Markdown snippet returned to the caller route; the
  reader header surfaces the snippet as selectable text for copying.
- `app/share.tsx` + `src/lib/shareCapture.ts` — share-in capture (#152):
  `expo-share-intent` delivers `ACTION_SEND` text/Markdown and images
  (`text/plain`, `text/markdown`, `image/*`); the root layout stages the
  draft in a pending store first, so a cold-start intent (arriving before
  the UI is ready) and a rotation re-delivery are handled once. The sheet
  previews the payload, lets the user pick an existing folder (or type one)
  and edit the note name, then writes text via `note_write` and images via
  `save_image`, linking each stored image from the note. Save/cancel resets
  the native intent; engine errors stay on the sheet with the draft intact.
- `app/editor.tsx` + `src/editor/Editor.tsx`, `useNoteEditor.ts`,
  `saveState.ts` — editor v1 (#155) behind the `EditorProps` interface the
  #130 spike proved swappable; the backend is the spike's decision, a
  native multiline `TextInput` kept **uncontrolled** (`defaultValue` plus a
  ref buffer, so typing never round-trips the document through React).
  Autosave reuses `@md/shared`'s `useNoteAutosave` (700 ms debounced
  `note_write`); writes are serialized and carry the disk `base`, so an
  external edit is refused as `stale` (REL-7) and the banner offers Reload
  (adopt disk, remount) or Overwrite. Save errors surface with Retry;
  pending text flushes when the app backgrounds (REL-1), on blur, back and
  unmount. Back (header or system) runs an unsaved-changes guard
  (Save/Discard/Cancel). #156 adds the formatting toolbar (bold, italic,
  heading, bullet list, task, inline code, link) that edits the field's last
  selection through `EditorHandle.applyEdit` (`format.ts` holds the pure
  wrap/toggle rules) and `[[` autocomplete: typing inside an open wikilink
  lists `note_list` matches (`wikilink.ts` filters and inserts
  `[[folder/note]]`), system back dismisses the popup first, and the
  suggestion rows sit above the toolbar so the keyboard stays up
  (`useEditorComposer.ts` holds the state). The reader header opens the
  editor for the current note, and the New note command (palette and vault
  header) starts an `Untitled*.md` (unique name) in the editor.
- `src/theme/tokens.generated.ts` — generated by `tools/md-codegen`
  (`make generate`); never edit by hand. `src/theme/theme.ts` maps the
  generated `light`/`dark` tokens onto the colour names `@md/ui`'s
  `theme.css` uses, applied as NativeWind CSS variables by
  `ThemeProvider`, so classes like `bg-background` follow light/dark.
- NativeWind 4 (Tailwind 3) for styling; versions are pinned to the Expo
  SDK 58 set verified for #123.

## iOS (CI-only)

There is no local Mac: iOS is built on GitHub's macOS runners (epic
#121). `ios/` is generated like `android/` (`expo prebuild -p ios`).
The vault-ffi Swift module in `modules/vault-ffi/ios/` mirrors the
Kotlin one: its podspec consumes the generated Swift bindings and the
`VaultFfi.xcframework` staged by `make mobile-ffi-ios` (macOS + Xcode
only). The `ios` job in `.github/workflows/mobile-ci.yml` builds the
simulator app; it runs on `workflow_dispatch` for now.

## Generated UniFFI bindings

`generated/kotlin-bindings/` holds UniFFI-generated Kotlin
(`uniffi.vault_ffi`, `uniffi.md_syntax`), consumed by the Expo module in
`modules/vault-ffi` as a Gradle source dir. `generated/swift-bindings/`
holds the Swift bindings for the same namespaces (plus the C FFI headers
and modulemaps), consumed by the module's iOS podspec. **Never
hand-edit** (the generated headers say so too) — regenerate with
`make generate`; CI drift-checks the result. These directories have no
README of their own by design: everything in them is generated output.
