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
via `make test-mobile`.

## Layout

- `app.config.ts` — Expo config: name `md`, `android.package`
  `com.clickca.md`, edge-to-edge, `minSdkVersion` 24 via
  `expo-build-properties`.
- `app/_layout.tsx` — root shell: gesture-handler root, `ThemeProvider`,
  safe-area provider, overlay-stack provider, router stack, themed
  status bar. Edge-to-edge is the SDK 58 default; surfaces compensate
  with `useSafeAreaInsets`.
- `app/index.tsx` — product home: boots through the vault manager
  (probe last vault → workspace, else welcome), then the #141 shell
  (safe-area header, drawer with the vault switcher, placeholder main
  surface — file tree is #144). Registers the `@md/shared` transport +
  host (`src/lib/sharedHost.ts`) before mounting `useVault`.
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
  `vault_make`, `vault_probe`); last-vault persistence
  (`md.lastVault` in SecureStore) and probe-gated reopen.
- `app/history.tsx` + `src/history/` — history screen (#150): note and
  vault scopes over `note_history`/`vault_history`, a revision diffed
  against the current note with native diff rows (shared `@md/shared`
  diff), and confirmed `note_restore`/`vault_restore` (the engine's
  `stale` guard against unsaved edits surfaces inline — sync first).
- `app/dev.tsx` — engine-bridge dev screen (#126) kept reachable for
  debugging the vault-ffi module and native integrations.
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
- `src/theme/ThemeProvider.tsx` — system light/dark from
  `useColorScheme`, resolved synchronously on first render (NativeWind
  vars + root background in the same frame, no flash); status-bar
  icons follow the resolved scheme.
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
  `save_image` → a Markdown snippet returned to the caller route; with no
  editor on this base yet (#155), the reader header button surfaces the
  snippet as selectable text for copying.
- `src/theme/tokens.generated.ts` — generated by `tools/md-codegen`
  (`make generate`); never edit by hand. `src/theme/theme.ts` maps the
  generated `light`/`dark` tokens onto the colour names `@md/ui`'s
  `theme.css` uses, applied as NativeWind CSS variables by
  `ThemeProvider`, so classes like `bg-background` follow light/dark.
- NativeWind 4 (Tailwind 3) for styling; versions are pinned to the Expo
  SDK 58 set verified for #123.

## Generated Kotlin bindings

`generated/kotlin-bindings/` holds UniFFI-generated Kotlin
(`uniffi.vault_ffi`, `uniffi.md_syntax`), consumed by the Expo module in
`modules/vault-ffi` as a Gradle source dir. **Never hand-edit** (the
generated headers say so too) — regenerate with `make generate`; CI
drift-checks the result. This directory has no README of its own by
design: everything in it is generated output.
