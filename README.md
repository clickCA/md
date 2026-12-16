# md

Personal Markdown vault with a Git-backed sync engine. One portable vault on
macOS, Linux, Windows, Android, and the web — Tauri desktop + web sharing one
React UI, Expo Android, all on one shared Rust core
(`docs/adr/2026-12-14-tauri-desktop-native-android.md`).

Plain `.md` files on disk, a standard git remote for syncing, conflicts preserved as
files — no lock-in, no proprietary format, no database of record.

## Download & install

Prebuilt builds live at
[github.com/clickCA/md/releases](https://github.com/clickCA/md/releases) (tagged
`v0.1.0-alpha.N` and flagged **Pre-release**). The download button on
[md-landing.pages.dev](https://md-landing.pages.dev) always points at the current one.

| Platform | Artifact | Notes |
| -------- | -------- | ----- |
| Windows x64 | Tauri bundle (`.msi`/`.exe`) | desktop app, unsigned — SmartScreen: *More info → Run anyway* |
| macOS (Apple Silicon + Intel) | Tauri bundle (`.dmg`) | desktop app, unsigned — right-click → **Open** on first launch |
| Linux x86_64 | Tauri bundle (`.deb`/`.rpm`/AppImage) | desktop app; needs WebKitGTK 4.1 at runtime |
| Android (arm64) | `md-android-arm64-native-debug.apk` | Expo (React Native) debug APK, sideload; Android 8.0+ |
| Web | `md-web-native.tar.gz` / live PWA | https://md-web.chanakorn-aramsak.workers.dev |

Older alpha releases built from the short-lived fully-native shells
(GTK4/WinUI3/SwiftUI, alpha.13–17) are superseded by the Tauri desktop
again as of 2026-12-14 — see the ADR above.

## Repository map

```
apps/                     ← only shipping hosts
├── desktop/              ←   Tauri 2 host (src-tauri shell, mounts @md/ui)
├── web/                  ←   browser/PWA host (OPFS backend + Worker, mounts @md/ui)
├── mobile/               ←   Expo / React Native over UniFFI (+ generated/ bindings)
└── landing/              ←   Astro landing page
packages/ui/              ← @md/ui: shared React UI + browser tests
core/                     ← all domain logic (Rust, zero UI)
├── vault-core/           ←   engine: vault, git sync, merge, search, history
├── vault-client/         ←   application assembly (ops + VaultSession + DTOs)
├── vault-ffi/            ←   UniFFI facade for Android
└── vault-wasm/           ←   planned web binding (see docs/adr/2026-12-14-*.md)
tools/                    ← Rust codegen, token sources (contracts/), perf budget (bench/)
docs/                     ← docs and ADRs
```

Each app, package, and crate group carries a `README.md` explaining
what belongs there — start with `apps/README.md` / `core/README.md`
for the two halves. ADR for the app split:
`docs/adr/2026-12-14-tauri-desktop-native-android.md`; folder placement:
`docs/adr/2026-12-14-repository-layout.md` (amended by
`docs/adr/2026-12-16-root-consolidation.md`); layering rules:
`docs/ARCHITECTURE.md`.

## Architecture

```
┌──────────────────────────────────────────────┐
│  desktop (Tauri) · web (PWA) · android        │
├──────────────────────────────────────────────┤
│  core/vault-core  (shared Rust engine)     │
│    vault      notes CRUD, FS scan            │
│    git        GitBackend trait               │
│               ├ gix: objects/fetch/merge     │
│               └ git2 (libgit2): push         │
│    merge      diff3 line merge (imara-diff)  │
│    sync       state machine + recovery       │
│    db         SQLite journal + conflicts     │
├──────────────────────────────────────────────┤
│  core/vault-core  bin: vault-cli           │
│    (test harness + crash-injection tests)    │
└──────────────────────────────────────────────┘
Files + SQLite index per vault · standard Git remote · single main branch
```

- **Merge policy**: non-overlapping edits auto-merge (line-level three-way);
  overlapping edits resolve last-writer-wins, loser preserved as
  `note.conflict-<ts>.md` and synced; edit beats delete (deleted version preserved)
- **Recovery**: every sync is journaled and idempotent — re-running after a kill
  at any state transition converges, and the remote ref only moves forward
- **Sync promise**: immediate sync when the app is active — auto-sync fires
  ~5 s after edits and on app focus (toggle in vault settings); opportunistic
  on mobile background windows (never guaranteed by the OS)
- **Search**: FTS5 index in the per-vault SQLite, stat-verified before every
  query and rebuilt on drift (external edits are always visible); non-ASCII
  queries (Thai, CJK, …) fall back to a line scan — see
  [docs/adr/2026-10-30-search-index.md](docs/adr/2026-10-30-search-index.md)
- **Path exclusions**: a `.quireignore` file at the vault root hides notes
  from the app (file tree, note listing, search, AI) without touching git —
  excluded notes stay on disk and in history, hidden from the app and —
  by default (selective sync) — from commits and pulls; a per-device
  "sync excluded files too" toggle forces a full sync with no data loss
  either way. Same habits as `.gitignore`: folders, globs, `!` re-include;
  the file itself syncs, so rules follow the vault across devices
- **AI knowledge**: related notes in the inspector (shared tokens + link
  graph), *ask your notes* with clickable citations, and a **summarize this
  folder** preview — Accept writes `Summary.md` through the normal note path;
  nothing is written before you accept, and excluded notes never enter a prompt

## Status

| Milestone | State |
| --------- | ----- |
| Sync spike: engine + merge + crash recovery, desktop test suite | ✅ done |
| Transport decision: hybrid gix + libgit2 push | ✅ done |
| Tauri 2 desktop app wired to the core | ✅ done |
| Editor UX, search index, image viewer, background scheduling | ✅ done |
| Alpha shipping: Android + Windows + macOS + Linux | ✅ `v0.1.0-alpha.N` |
| iOS / iPadOS | ⬜ deferred (future `md-ios`, follows Android pattern) |
| Signed installers + auto-updates | ⬜ backlog |

Full design + gitoxide evaluation log:
[docs/adr/2026-10-12-git.md](docs/adr/2026-10-12-git.md)

## Release flow

`main` is integration; the `release` branch is what ships:

1. merge PRs to `main` (CI gates everything)
2. **Actions → "Promote to release"** (manual dispatch) merges `main` → `release`
3. cut a tag from the release branch — CI then builds Windows, macOS, and Linux
   bundles and attaches them to a GitHub Pre-release
4. finish the per-platform bits (Android APK is in the same workflow;
   landing link bump is automated) per [docs/RELEASING.md](docs/RELEASING.md)

Artifacts carry numeric semver (`0.1.0`); prerelease-ness is the tag suffix
(`v0.1.0-alpha.N`) plus the GitHub Pre-release flag.

## Commands

One entry point from the repo root — `make` orchestrates across ecosystems;
each ecosystem keeps its native tooling (pnpm owns JS scripts, cargo owns
Rust invocations, and neither duplicates the other):

| Command             | Purpose                                   |
| ------------------- | ----------------------------------------- |
| `make setup`        | Install dependencies (pnpm + cargo fetch) |
| `make dev`          | Web PWA dev server → http://localhost:1421 (alias: `dev-web`) |
| `make dev-landing`  | Landing page dev server → http://localhost:4321 |
| `make desktop`      | Tauri desktop app in dev → http://localhost:1420 (needs WebKitGTK on Linux + a display) |
| `make desktop-build` | Tauri release bundle for this OS |
| `make android-emulator` | Boot the Android emulator (`mdtest35`; needs Linux KVM — §4a of RUNNING) |
| `make mobile-run`   | Build + install + launch Android on a connected device/emulator |
| `make android-emulator-stop` | Stop the emulator gracefully |
| `make lint`         | oxlint + clippy (warnings are errors)     |
| `make format-check` | Verify Prettier + rustfmt formatting      |
| `make typecheck`    | TypeScript 7, no emit                     |
| `make test`         | Vitest + cargo test over both workspaces  |
| `make build`        | Frontend build + Rust workspace compile   |
| `make check`        | Full verification suite (mirrors CI)      |
| `make android-log`  | Follow logcat for the installed app       |
| `make clean`        | Remove build artifacts                    |

**Running each platform locally (prereqs, ports, troubleshooting):
[`docs/RUNNING.md`](docs/RUNNING.md).**

Granular targets: `lint-js` / `lint-rust`, `test-js` / `test-rust`,
`format-js` / `format-rust` (plus `-check` variants), `build-js` / `build-rust`,
`build-landing`, `build-web`, `mobile-app`. Run `make` with no arguments
to list them.

## Test suite

```
make test-rust      # 19 tests: happy path, concurrent edits, delete-vs-edit,
                    # offline-then-online, nested dirs, line-merge units,
                    # SIGKILL convergence at every sync state
make test-js        # frontend suite (Vitest browser tests)
make check          # every quality gate in one shot
```

Quality gates and layout are documented in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); the UI ⇄ Rust command contract is
[docs/api.md](docs/api.md); the shipping checklist is
[docs/RELEASING.md](docs/RELEASING.md).

## Toolchain

- Rust 1.99.1 (pinned in `rust-toolchain.toml`)
- pnpm 12 (frontend), Node ≥ 26, GNU make (developer entry point)
- TypeScript 7 (native `tsc`); oxlint for JS/TSX linting
- Linux desktop (Tauri) build deps: `libwebkit2gtk-4.1-dev libgtk-3-dev` (see `docs/RUNNING.md` §0); Android builds vendor libgit2 via cmake/NDK
