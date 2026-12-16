# md-mobile — Expo host (scaffold)

React Native host for `md` on Expo SDK 58 / React Native 0.88, built with
Continuous Native Generation: the `android/` and `ios/` folders are
**generated, never committed** (see `.gitignore`). This is a scaffold only —
one placeholder route, no vault module or real screens yet (#123).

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
- `app/_layout.tsx` — gesture-handler root, safe-area provider, router stack.
- `app/index.tsx` — placeholder route using the theme colours from
  `contracts/tokens.json` (hex conversions in `tailwind.config.js`).
- NativeWind 4 (Tailwind 3) for styling; versions are pinned to the Expo
  SDK 58 set verified for #123.
