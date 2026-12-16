# Running md locally — desktop, web, Android

One `make` entry point per app, from the repo root. `make` with no
arguments lists all targets. Apps: `apps/desktop` (Tauri host), `apps/web`
(PWA host) — both mount `packages/ui` — `apps/android` (Compose),
`apps/landing` (Astro).
Decision: `docs/adr/2026-12-14-tauri-desktop-native-android.md`.

## 0. One-time setup (all apps)

| Tool       | Version                                                                 | Check              |
| ---------- | ----------------------------------------------------------------------- | ------------------ |
| Node       | ≥ 26                                                                    | `node --version`   |
| pnpm       | 12.9.1 (`corepack enable` picks it up from `packageManager`)            | `pnpm --version`   |
| Rust       | pinned by `rust-toolchain.toml` — rustup fetches it on first build      | `rustc --version`  |
| GNU make   | any 4.x                                                                 | `make --version`   |
| git        | ≥ 2.30                                                                  | `git --version`    |

```bash
make setup   # pnpm install + cargo fetch --locked
```

App extras (only needed for that app):

| App             | Extra requirement                                                                 |
| --------------- | --------------------------------------------------------------------------------- |
| Desktop (Tauri) | Linux: `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev patchelf` (Debian/Ubuntu) or `webkit2gtk-4.1 gtk3` (Arch) + a graphical session. Windows/macOS: their platform toolchains (MSVC / Xcode) via the Tauri prerequisites. |
| Android         | JDK 17 + Android SDK with NDK 27; conventionally exported via `~/Android/env.sh`. Emulator additionally needs Linux KVM (`/dev/kvm`, §4a) |

`~/Android/env.sh` template (the Makefile sources it when present):

```bash
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME="$HOME/Android/Sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export NDK_HOME="$ANDROID_HOME/ndk/27.2.12479018"
```

## 1. Web PWA (browser) — the quickest start

```bash
make dev        # alias: make dev-web
```

- Open **http://localhost:1421** — use `localhost`, not `127.0.0.1`: the dev
  server binds IPv6 `::1` only, so `127.0.0.1:1421` refuses the connection.
- This is the shared React UI on the OPFS browser backend. Vaults live in
  the browser profile; git sync/history are degraded in-browser (below).
  For real git sync use the desktop app (§2) or Android (§4).
- Stop: `Ctrl+C`. Port 1421 is strict — if it is taken, the server exits
  with an error instead of picking another port; free the port and retry.

Production bundle: `make build-web` → `apps/web/dist-web`, served by
the Cloudflare Worker (`make deploy-web`) or any static host.
`make test-web` runs the backend unit tests; `make web-smoke` boots the
built PWA in Chromium and creates a vault end to end.
`pnpm --filter md-web deploy:web:check` does a wrangler dry run without
publishing (deploy itself needs `wrangler login` once).

### How the web boundary swap works

The UI calls `invoke("command", args)` from `@tauri-apps/api/core`. The web
Vite config aliases that module to `apps/web/src/tauri/core.ts`, whose
`invoke` dispatches to handlers registered by
`apps/web/src/backend/commands.ts`. No UI call site changes; the same alias
trick covers the opener/dialog/clipboard/updater/process plugins.
`isWeb` in `packages/ui/src/lib/platform.ts` (true only under `--mode web`)
selects the sandboxed vault manager instead of the native folder picker.

Works: vault create/open/list, note CRUD/move, folders, snapshot, full-scan
search, broken-link report, image save, file bytes, remote URL management,
selective-sync setting, PWA install/offline shell. Degrades with a typed
error (or empty result): git sync/history/restore, clone, branch operations,
agent runs and inline AI (they execute local CLIs). The browser vault is
local to one browser profile; use the native app for git sync.

Storage: notes are plain files in OPFS under `/vaults/<name>`;
registry/settings/remotes use `localStorage` keys prefixed `md.web.`;
the service-worker shell cache is `md-web-v1`. Decision record:
`docs/adr/2026-12-08-web-pwa-on-workers.md`.

## 2. Desktop (Tauri) — the local app

```bash
make desktop        # Tauri dev: Vite on :1420 + Rust shell (src-tauri)
make desktop-build  # release bundle for this OS → target/release/bundle/
```

- Same React UI as the web PWA, but commands run in-process against
  `core/vault-client` (real folders, git sync, agent CLIs).
- Linux needs the WebKitGTK/GTK dev libraries (§0) and a display
  (`$DISPLAY`/`$WAYLAND_DISPLAY`); SSH needs `ssh -X` or Wayland.
- The binary is the workspace `md-desktop` crate
  (`apps/desktop/src-tauri`); bundles are unsigned on every OS —
  expect SmartScreen (Windows) / right-click→Open (macOS) on first launch.
- `make desktop-build` passes `--no-sign` when no updater signing key is
  set, so local bundles build without `.sig` updater artifacts instead of
  failing after bundling. Set `TAURI_SIGNING_PRIVATE_KEY` (key contents or
  path; `TAURI_PRIVATE_KEY` is an alias) for a signed local build, e.g.
  `TAURI_SIGNING_PRIVATE_KEY=~/.tauri/md-app.key`.

## 3. Landing page (Astro)

```bash
make dev-landing
```

- Open **http://localhost:4321**. Astro's dev server daemonizes: `make`
  returns immediately while the server keeps running.
- Stop: `pnpm --filter md-landing exec astro dev stop` (`Ctrl+C` alone
  won't stop it).
- Production: `make build-landing` → `apps/landing/dist` (committed on
  purpose; see `apps/landing/README.md`).

## 4. Android (Compose + UniFFI)

```bash
make android-emulator       # boot the emulator (see §4a; skips if already up)
make android-run            # builds FFI lib + debug APK, installs, launches
make android-log            # follow logcat (separate terminal)
make android-emulator-stop  # graceful emulator shutdown (adb emu kill)
```

- Needs a connected device or a booted emulator. `make android-run` fails
  fast with a hint when nothing is attached — boot one with
  `make android-emulator` (or attach a device), then retry.
- It runs `adb install -r -d -g …app-debug.apk` (the `-d` allows installing
  an older debug build over a newer one, `-g` grants permissions) and starts
  `com.clickca.md/.MainActivity`. With several devices/emulators attached it
  targets the first one (`adb devices` order). The UI follows the system
  light/dark setting, using the same design tokens as web. APK: `apps/android/app/build/outputs/apk/debug/app-debug.apk`.
- The `.so` is arm64; it runs on an x86_64 emulator via translation (slower),
  best on an arm64 device/emulator image.
- Build only: `make android-app`.

### 4a. Running the Android emulator on Linux

The emulator is the SDK's bundled QEMU (`~/Android/Sdk/emulator/emulator`) —
no separate QEMU install is needed. An emulator instance is a virtual device
(AVD) booted from a system image; on an x86_64 host use an `x86_64` image
(KVM-accelerated), on arm64 use an `arm64-v8a` image.

**Prerequisites (one time)**

1. Hardware acceleration: KVM. Enable Intel VT-x / AMD-V in BIOS/UEFI, then
   verify — expect `accel: 0` and "KVM … is installed and usable":

   ```bash
   ~/Android/Sdk/emulator/emulator -accel-check
   ls -l /dev/kvm   # must exist and be readable/writable by your user
   ```

   If the emulator complains about permissions, your user is not in the
   `kvm` group (or `/dev/kvm` is root-only): `sudo usermod -aG kvm $USER`,
   then log out/in (or reboot) and retry.
2. SDK components (needs JDK 17 on `PATH`; accept licenses when prompted):

   ```bash
   source ~/Android/env.sh   # export ANDROID_HOME=~/Android/Sdk, JAVA_HOME, …
   sdkmanager "platform-tools" "platforms;android-35" "build-tools;35.0.0" \
     "system-images;android-35;google_apis;x86_64" "emulator"
   ```

   On arm64 hosts swap `x86_64` for `arm64-v8a`. The NDK (§0) is only needed
   to build the APK (`make android-app`), not to boot the emulator.
3. Create an AVD (one time; `mdtest35` below is the default this repo's
   make targets assume — Android 35, Pixel 6 profile, API 35 Google APIs):

   ```bash
   avdmanager create avd -n mdtest35 \
     -k "system-images;android-35;google_apis;x86_64" -d pixel_6 --abi x86_64 --force
   emulator -list-avds        # mdtest35
   ```

**Boot / stop (the usual flow)**

```bash
make android-emulator                    # boot mdtest35 as emulator-5554, wait for boot
make android-run                         # build + install + launch the app
make android-log                         # logs
make android-emulator-stop               # stop (graceful: adb emu kill, snapshot saved)
```

- `make android-emulator` is idempotent: if `emulator-5554` is already
  booted it says so and exits 0 instead of starting a second copy. It waits
  up to 180 s for `sys.boot_completed`; emulator output goes to
  `/tmp/md-emulator.log`.
- Overrides: `ANDROID_AVD=mdtest make android-emulator` boots a different
  AVD; `ANDROID_SERIAL=emulator-5556 make android-emulator` boots a second
  instance on port 5556 (use a different AVD for it — the same AVD cannot
  run twice at once); `ANDROID_SERIAL=all make android-emulator-stop` stops
  every running emulator.
- Prefer `make android-emulator-stop` (or closing the emulator window) over
  `kill`/`pkill qemu`: `adb emu kill` shuts the guest down cleanly and saves
  a snapshot, so the next boot is fast and no lock files are left behind.

**Manual equivalents (what the make targets wrap)**

```bash
emulator -list-avds                                   # list AVDs
emulator -avd mdtest35 &                              # windowed boot (background)
emulator -avd mdtest35 -no-window -no-audio \
  -gpu swiftshader_indirect &                         # headless (SSH/CI/no display)
adb devices                                           # emulator-5554  device
adb -s emulator-5554 emu kill                         # graceful stop
emulator -avd mdtest35 -wipe-data &                   # factory-reset the AVD
```

Serials follow the console port: emulator-5554, emulator-5556, … (even
ports, stepping by 2). `adb` lives in `~/Android/Sdk/platform-tools/` —
the make targets resolve it via `$ANDROID_HOME` (from `~/Android/env.sh`).

## 5. Rust core CLI (engine smoke test, no UI)

```bash
cargo run -p vault-core --bin vault-cli -- init <vault-dir> <remote-url>
cargo run -p vault-core --bin vault-cli -- bench <vault-dir> 2000 120   # or: make bench
```

## 6. Product tour — once an app is running

**First run:** the vault picker offers one-step setup for a folder — it
`git init`s the folder, creates the SQLite journal, and opens the workspace
(optionally paste a Git remote now, or later in Vault settings). Workspace:
left sidebar (files · search · source control), center Markdown editor
(inline preview as you type, `Ctrl E` for the full rendered page), right
inspector (word count, reading time, heading outline).

### The 60-second feature tour

| Do this | What happens |
| --- | --- |
| `Ctrl N`, type a title, write Markdown | Inline preview as you type (`Ctrl E` renders the full page); autosaves 700 ms after you stop typing |
| Paste an image into a note | Saved into the vault, rendered inline; click it → zoom/pan/rotate viewer |
| `Ctrl K` (or sidebar → search) | Full-text search (FTS5), relevance-ranked, click a hit to jump to the line |
| Sidebar → source control | Local-ahead/remote-ahead status, recent sync journal, push/pull/sync buttons |
| Create a `.quireignore` with `private/` in the vault | Those notes vanish from the file tree and search — but stay on disk, tracked, and synced like any other note |
| Set a remote + edit for ~5 s | Auto-sync fires by itself; failures show quietly inside the panel |
| Edit the same note on another clone, sync both | Non-overlapping edits merge; overlapping edits keep both (`.conflict-<ts>-<oid>.md`) |
| Right-click in the editor, preview or any input | Cut · Copy · Paste · Select All — the same menu on macOS, Windows and Linux; `Cmd`/`Ctrl+C` `X` `V` work in the editor everywhere |
| Open the same folder in any other editor | Plain Markdown + plain Git — everything keeps working; Quire's search picks up the change on its next query |
| `Ctrl Shift A` (or the ✨ button) | AI agent panel: pick opencode / Claude Code / codex, prompt it, watch it edit your vault live, open what it changed, sync normally |
| Right-click a folder → **Summarize with AI** | One inline-AI run reads that folder's visible notes (`.quireignore` respected) and previews a summary; **Accept** writes `Summary.md` through the normal note path, so git and search see it. `Ctrl K` → *AI: Summarize folder…* does the same for the open note's folder |
| Select text in the editor → **AI** | The preset menu — Rewrite · Improve writing · Summarize · Continue writing — proposes a diff right where you are: Accept applies it, Discard leaves the note byte-identical; a note edited mid-request refuses the suggestion as stale |
| Vault settings (gear) | Remote URL, auto-sync toggle, theme switch |
| Typography (top-bar **T**, or `Ctrl K` → Typography) | Pick a font family and size for Writing, Reading and Code — applied instantly and saved per machine |

**Where the data lives:** `<vault>/` holds your `*.md` files + images (plain
files), `<vault>/.git/` is history owned by real Git, and
`<vault>/index.db` is a rebuildable index (search + sync journal) —
delete it anytime. The vault is portable: copy it, clone it, push it to
any Git host.

**What is not in this build:** iOS is deferred (future `md-ios` over the
Android pattern); conflict auto-resolution is excluded by design (resolving
conflicts stays a human decision); cloud service, realtime collaboration
and plugins are out of the product boundary on purpose. AI is a *client*
integration, not a bundled model — the agent panel drives your own
opencode / Claude Code / codex CLI in the vault folder (BYO auth, BYO
model); see `docs/adr/2026-11-06-coding-agent-panel.md`.

## Ports at a glance

| Port | What                                  | Command              |
| ---- | ------------------------------------- | -------------------- |
| 1420 | Tauri desktop dev (Vite)              | `make desktop`       |
| 1421 | Web PWA dev (Vite, `localhost` only)  | `make dev`           |
| 4321 | Landing dev (Astro, daemonized)       | `make dev-landing`   |

## Troubleshooting

| Symptom                                                        | Fix                                                                                     |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `127.0.0.1:1421` refuses, `localhost:1421` works               | Expected — Vite binds IPv6 `::1`. Use `localhost`.                                      |
| `make dev` exits immediately / port 1421 in use                | Another dev server holds it (strict port). Stop it (`Ctrl+C`) and retry.                |
| `make desktop` exits / port 1420 in use                        | Tauri dev uses fixed port 1420; free it and retry.                                      |
| Landing page still up after `Ctrl+C`                           | Astro daemonized — stop it with `pnpm --filter md-landing exec astro dev stop`.       |
| `webkit2gtk-4.1 not found` / Tauri build failure (Linux)       | Install the WebKitGTK dev files (§0), then rebuild.                                     |
| Desktop app exits instantly, no window                         | Run it inside a graphical session (`$DISPLAY` set); SSH needs `ssh -X` or Wayland.      |
| `android-run: no device/emulator connected`                    | Boot an emulator (`make android-emulator`) or attach a device; check with `adb devices`. |
| `emulator -accel-check` fails / "requires hardware acceleration" | KVM unavailable: enable VT-x/AMD-V in BIOS, fix `/dev/kvm` access (user in `kvm` group, §4a). Without it the emulator won't boot x86_64 images. |
| Second emulator won't start / port 5554 in use               | Boot it on another port with a different AVD: `ANDROID_AVD=<other> ANDROID_SERIAL=emulator-5556 make android-emulator`. |
| Emulator window is black / GPU crash                         | Software rendering fallback: boot manually with `-gpu swiftshader_indirect` (§4a), or update host GPU drivers. |
| `make android-emulator` says AVD not found                   | Create it (§4a step 3) or point `ANDROID_AVD` at one from `emulator -list-avds`.         |
| `INSTALL_FAILED_VERSION_DOWNGRADE` doing manual `adb install`  | Use `make android-run` (passes `-d`), or `adb uninstall com.clickca.md` first.          |
| `android-ffi-lib: set NDK_HOME`                                | Create `~/Android/env.sh` (§0) or export `NDK_HOME` yourself.                           |
| `make check` fails on clippy in CI but not locally              | `rustup component add rustfmt clippy` — CI pins the same toolchain.                     |
| Sync asks for credentials repeatedly                            | It shouldn't once a token is stored for the remote (`git credential approve` or the keychain); the engine reuses git's configured credential helpers. The dialog only appears when no usable credential exists locally. |
| Search index feels stale after bulk import                      | It isn't — the next query stats the files and rebuilds. To force it: delete `<vault>/index.db`. |
| Windows path errors opening a vault                             | Keep vaults off network drives; sync indices dislike SMB latency.                      |
