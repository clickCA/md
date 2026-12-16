# md-mobile — Expo host

React Native host for `md` on Expo SDK 58 / React Native 0.88, built with
Continuous Native Generation: the `android/` and `ios/` folders are
**generated, never committed** (see `.gitignore`). The product app shell
(#141) is the home route: native drawer, system-back overlay stack,
safe areas, system theme. Vault screens land on top of it (#143+); the
engine-bridge spike screen stays reachable at `/dev`.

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

## Layout

- `app.config.ts` — Expo config: name `md`, `android.package`
  `com.clickca.md`, edge-to-edge, `minSdkVersion` 24 via
  `expo-build-properties`.
- `app/_layout.tsx` — root shell: gesture-handler root, `ThemeProvider`,
  safe-area provider, overlay-stack provider, router stack, themed
  status bar. Edge-to-edge is the SDK 58 default; surfaces compensate
  with `useSafeAreaInsets`.
- `app/index.tsx` — product home (the app shell): safe-area header with
  the drawer button, placeholder main surface (file tree is #144), and
  the drawer with placeholder content.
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
- `src/theme/ThemeProvider.tsx` — system light/dark from
  `useColorScheme`, resolved synchronously on first render (NativeWind
  vars + root background in the same frame, no flash); status-bar
  icons follow the resolved scheme.
- `src/theme/tokens.generated.ts` — generated by `tools/md-codegen`
  (`make generate`); never edit by hand. `src/theme/theme.ts` maps the
  generated `light`/`dark` tokens onto the colour names `@md/ui`'s
  `theme.css` uses, applied as NativeWind CSS variables by
  `ThemeProvider`, so classes like `bg-background` follow light/dark.
- NativeWind 4 (Tailwind 3) for styling; versions are pinned to the Expo
  SDK 58 set verified for #123.
