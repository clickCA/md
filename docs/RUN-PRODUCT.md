> **How to run each app** (desktop, web, landing, Android): see
> [`docs/RUNNING.md`](RUNNING.md). This file covers the product tour
> once an app is running.

# Running Quire — from patch to product

Everything you need to apply the patch series, start the app, and exercise
every feature. Time from zero to running app: ~10 minutes (plus one-time
toolchain setup).

## 1. Prerequisites

| Tool    | Version            | Check                |
| ------- | ------------------ | -------------------- |
| Node    | ≥ 26               | `node --version`     |
| pnpm    | 12                 | `pnpm --version`     |
| Rust    | 1.99 (pinned)      | `rustc --version`    |
| GNU make| any 4.x            | `make --version`     |
| git     | ≥ 2.30             | `git --version`      |

Rust is installed via [rustup](https://rustup.rs) — the repo's
`rust-toolchain.toml` pins the exact toolchain and rustup fetches it
automatically on the first build. The Tauri desktop additionally needs
the WebKitGTK dev libraries on Linux:

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev libgtk-3-dev   # Debian/Ubuntu
sudo pacman -S webkit2gtk-4.1 gtk3                           # Arch
```

Android needs JDK 17 + the Android SDK/NDK.
Per-platform details: [`docs/RUNNING.md`](RUNNING.md) §0.

## 2. Apply the patch series

```bash
git clone https://github.com/clickCA/md && cd md
git checkout -b feat/image-viewer main
git am /path/to/quire-patch/0001-*.patch \
       /path/to/quire-patch/0002-*.patch \
       /path/to/quire-patch/0003-*.patch \
       /path/to/quire-patch/0004-*.patch \
       /path/to/quire-patch/0005-*.patch
```

(Or squash everything instead: `git apply quire-all-in-one.diff`, commit once.)

## 3. Build and run

```bash
make setup      # pnpm install + cargo fetch
make check      # full gate: lint, format, typecheck, all frontend and Rust
                # tests, both builds, landing, bundle budget
make dev        # → web PWA in the browser at http://localhost:1421 (Vite hot reload)
make bench      # large-workspace perf snapshot (release; 2k notes by
                # default — override with BENCH_NOTES/BENCH_WORDS); not
                # part of make test
```

That's the browser build. The desktop and Android builds (same engine):

```bash
make desktop      # Tauri desktop app (real folders, git sync, agent CLIs)
make android-run  # install + launch Android on a connected device/emulator
```

Full per-platform guide: [`docs/RUNNING.md`](RUNNING.md).

## 4. First run — what you will see

1. **Vault picker** (empty start). Click *Choose folder* → pick or create an
   empty folder → Quire offers one-step setup: it `git init`s the folder,
   creates the SQLite journal, and opens the workspace. Optionally paste a
   Git remote URL now, or later in Vault settings.
2. **Workspace**: left sidebar (files · search · source control tabs), center
   Markdown editor (renders inline while you type, `Ctrl E` for the rendered preview), right inspector (word count, reading time, heading outline).

### The 60-second feature tour

| Do this                                                | What happens                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------- |
| `Ctrl N`, type a title, write Markdown                  | Inline preview as you type (`Ctrl E` renders the full page); autosaves 700 ms after you stop typing |
| Paste an image into a note                              | Saved into the vault, rendered inline; click it → zoom/pan/rotate viewer |
| `Ctrl K` (or sidebar → search)                          | Full-text search (FTS5), relevance-ranked, click a hit to jump to the line |
| Sidebar → source control                                | Local-ahead/remote-ahead status, recent sync journal, push/pull/sync buttons |
| Create a `.quireignore` with `private/` in the vault    | Those notes vanish from the file tree and search — but stay on disk, tracked, and synced like any other note |
| Set a remote + edit for ~5 s                            | Auto-sync fires by itself; failures show quietly inside the panel   |
| Edit the same note on another clone, sync both          | Non-overlapping edits merge; overlapping edits keep both (`.conflict-<ts>-<oid>.md`) |
| Right-click in the editor, preview or any input         | Cut · Copy · Paste · Select All — the same menu on macOS, Windows and Linux; `Cmd`/`Ctrl+C` `X` `V` work in the editor everywhere |
| Open the same folder in any other editor                | Plain Markdown + plain Git — everything keeps working; Quire's search picks up the change on its next query |
| `Ctrl Shift A` (or the ✨ button)                        | AI agent panel: pick opencode / Claude Code / codex, prompt it, watch it edit your vault live, open what it changed, sync normally |
| Right-click a folder → **Summarize with AI** | One inline-AI run reads that folder's visible notes (`.quireignore` respected) and previews a summary; **Accept** writes `Summary.md` through the normal note path, so git and search see it. `Ctrl K` → *AI: Summarize folder…* does the same for the open note's folder |
| Select text in the editor → **AI**                      | The preset menu — Rewrite · Improve writing · Summarize · Continue writing — proposes a diff right where you are: Accept applies it, Discard leaves the note byte-identical; a note edited mid-request refuses the suggestion as stale |
| Vault settings (gear)                                   | Remote URL, auto-sync toggle, theme switch                          |
| Typography (top-bar **T**, or `Ctrl K` → Typography)    | Pick a font family and size for Writing, Reading and Code — applied instantly and saved per machine |

## 5. Where the data lives

```
<vault>/            ← YOUR data: *.md files + images, plain files
<vault>/.git/       ← history, owned by real Git
<vault>/index.db    ← rebuildable index (search + sync journal); delete anytime
```

The vault is portable: copy it, clone it, push it to any Git host. If Quire
disappeared tomorrow, you'd lose nothing but the app.

## 6. Troubleshooting

| Symptom                                      | Fix                                                                    |
| -------------------------------------------- | ---------------------------------------------------------------------- |
| `webkit2gtk-4.1 not found` on Linux          | Install the Tauri/WebKitGTK dev packages from §1                       |
| `make check` fails on clippy in CI but not locally | `rustup component add rustfmt clippy` — CI pins the same toolchain |
| Browser tests skip/fail                       | `pnpm --filter md-desktop exec playwright install chromium`                |
| Per-platform run problems (ports, adb, SDK)  | See the troubleshooting table in [`docs/RUNNING.md`](RUNNING.md)       |
| Sync asks for credentials repeatedly          | It shouldn't, once a token is stored for the remote (e.g. `git credential approve` or the keychain); the engine reuses git's configured credential helpers. The dialog only appears when no usable credential exists locally |
| Search index feels stale after bulk import    | It isn't — the next query stats the files and rebuilds. If you want to force it: delete `<vault>/index.db` |
| Windows path errors opening a vault           | Keep vaults off network drives; sync indices dislike SMB latency       |

## 7. What is not in this build

- **Mobile (Android)**: Android ships as a native Compose debug APK
  (`make android-run`); iOS is deferred (future `md-ios`). See
  [`docs/RUNNING.md`](RUNNING.md).
- **Auto-resolution of conflicts**: by design. Auto-sync will happily sync
  conflicts into being, but resolving them stays a human decision.
- **Cloud service, realtime collaboration, plugins**: excluded from the
  product boundary on purpose.
- **AI**: shipped as a *client* integration, not a bundled model. The AI agent
  panel drives your own opencode / Claude Code / codex CLI in the vault folder
  (BYO auth, BYO model — Quire never sees credentials); see
  `docs/adr/2026-11-06-coding-agent-panel.md`.
