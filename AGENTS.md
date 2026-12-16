# AGENTS.md — working rules for coding agents (and humans) in this repo

`md` is a personal Markdown vault: React UI (`platforms/web/src`) + native shells on a shared Rust
core (`core/vault-core/`), plus an Astro landing page (`platforms/landing/`). Notes are
plain files; syncing is any standard git remote; conflicts become conflict-copies.

## Command map — `make` owns orchestration

- Every canonical invocation is a Makefile target. Do not invent parallel scripts;
  add/extend a target instead, and keep it in sync with CI (`.github/workflows/`).
- **Linux CI deps**: the Rust workspace needs no GUI/system deps beyond a C
  toolchain (the hosted runner ships one), so the Rust jobs run directly on
  `ubuntu-latest` — no container, no apt step. The one exception is the GTK 4
  Linux app (`platforms/linux`, detached from the workspace): its jobs
  apt-install `libgtk-4-dev pkg-config` on the runner (`native-ci.yml`,
  `release.yml`). See `docs/adr/2026-12-13-remove-ci-builder-image.md`
  (supersedes the 2026-11-06 builder-image ADR, obsolete since the Tauri
  shell was deleted).
- Canonical gates (what CI runs, what "done" means):

  | Gate | Target | Backend |
  | --- | --- | --- |
  | Lint | `make lint` | oxlint (JS/TSX) + `clippy --workspace --all-targets -- -D warnings` |
  | Format | `make format-check` | Prettier + `cargo fmt --check` |
  | Types | `make typecheck` | TypeScript 7 native `tsc --noEmit` |
  | Tests | `make test` | Vitest (browser) + `cargo test --workspace` |
  | Build | `make build` | `vite build` + `cargo build` |

- `make check` = all of the above. **A change is not done until `make check` is green.**
- Agent issue loop: `.agents/skills/pick-up-issue/` — "pick up #N" / "pick up next ready issue"
  implements one `ready-for-agent` issue, opens the PR, waits for CI, and stops; **the human
  merges** (see `docs/adr/2026-12-15-agent-pick-up-issue-skill.md`).
- JS: pnpm only, workspace filters (`pnpm --filter md-web …`). Rust: cargo directly
  (`make test-rust` etc. wrap it). Never add npm/yarn scripts.

## Language & code rules

### Rust (`core/`, `server/`)
- Edition 2024 (`core/*`, `server/`) / workspace conventions in `Cargo.toml`; warnings are
  errors (`-D warnings`) — fix lints, don't `#[allow]` past them without a comment
  explaining why.
- Keep the engine UI-free: `vault-core` never imports Tauri/React concerns; UI ⇄
  core talks only through `vault-client` (stateless ops / `VaultSession`),
  documented in `docs/api.md`. Legacy Tauri commands are thin delegates —
  new application assembly belongs in `core/vault-client`, never in shells.
  REL-11 path containment lives in `vault-core` (`resolve_inside`) — do not
  re-implement it in adapters.
- New engine behavior ships with tests in `core/vault-core/tests/` (sync state
  machine changes: cover crash/kill convergence — see `kill_tests.rs`).
- Rustfmt is law (`cargo fmt`); keep `Cargo.lock` committed and consistent —
  `cargo tree -q >/dev/null` after any manifest edit.

### TypeScript / React (`platforms/web/src`)
- TypeScript 7 (native) for `tsc`; **oxlint** for linting (`.oxlintrc.json`) — do
  not reintroduce ESLint/typescript-eslint (TS 7 has no API for it; see commit
  `99048ff`).
- Formatting: Prettier, repo defaults (`make format-js`). Run it on touched files.
- React rules of hooks: errors. `exhaustive-deps` and `set-state-in-effect` are
  **warnings with a no-growth policy** — the existing occurrences are tracked UI
  debt (see `.oxlintrc.json`); never add new ones.
- Browser tests live next to components (`*.test.tsx`, Vitest browser mode on
  Playwright Chromium). Add tests for viewer/editor behavior changes.

### Landing (`platforms/landing/`)
- Astro + Tailwind; reuse tokens from `platforms/web/src/theme.css` — don't fork
  the design system. Rebuild `platforms/landing/dist` (`pnpm build:landing`) whenever
  `platforms/landing/src` changes; `dist` is committed on purpose.

## Git, branches, commits

- PRs into `main` only; CI must pass before merge. `main` is integration; the
  `release` branch is the shipping line (see `docs/RELEASING.md`).
- Commit style: `scope: imperative summary` — scope is the area (`web:`,
  `vault-core:`, `landing:`, `build:`, `packaging:`, `docs:`). One concern per
  commit; explain *why* in the body when it isn't obvious.
- Never commit: keystores/signing material (`*.jks`, `keystore.properties`),
  generated Android build outputs (`platforms/android/app/build`), or personal note content
  (`platforms/web/src/components/quire/vaultCorpus.generated.ts` — it's gitignored;
  keep it that way).

## Versioning & releases (read `docs/RELEASING.md` before shipping)

- **Artifacts carry numeric semver only** (`0.1.0`) — deb/rpm versions cannot
  contain the SemVer prerelease dash; the tauri bundler rejects it (burned us:
  run `42149401828` vs `41326369898`).
- Prerelease-ness lives in the tag (`v0.1.0-alpha.N`) + GitHub **Pre-release**
  flag + release title/landing copy. Never bump version strings per alpha.
- Release order: PRs → `main` → **Actions → "Promote to release"** (merges
  `main` → `release`) → cut tag from `release` **locally** (tag pushes made with
  `GITHUB_TOKEN` do not trigger workflows) → Release workflow builds Windows,
  macOS, Linux → then `make android-app` APK, `make pacman-publish`, landing button
  pointer.
- Never re-point a tag while its Release run is in flight — two runs race on
  asset uploads. Cancel the old run first.
- `release.yml` builds from `github.ref_name`, never from the app version; keep
  it that way.

## Platform-specific gotchas

- **Android**: `.cargo/config.toml` forces `-Wl,-z,max-page-size=16384` on every
  Android target — 4 KB-aligned `.so` files fail to load on 16 KB-page devices.
  Do not remove it. APKs are arm64 (`make android-app`); the local toolchain lives in
  `~/Android/env.sh` (source it before any Gradle/Android build).
- **Windows/macOS bundles are unsigned** — installer UX notes belong in release
  notes; don't add fake signing config.
- **Landing + pacman repo** deploy from local `wrangler` (`wrangler login` once);
  `md-landing` and `md-repo` are separate Pages projects — don't mix their
  deploy directories.

## Dependencies & supply chain

- Bumps: `pnpm up --latest -r` + `cargo update`, then full `make check`.
- `pnpm-workspace.yaml` `minimumReleaseAgeExclude` pins exist on purpose
  (supply-chain hold-back on brand-new packages); don't delete entries casually.
- TypeScript stays on the native `typescript` package (7.x). If a tool claims it
  needs the TS 6 API, the answer is oxlint/no-tool, not the compat package.

## Docs duty

Decisions get an ADR (`docs/adr/`); contract changes update `docs/api.md`;
architecture changes update `docs/ARCHITECTURE.md`; shipping changes update
`docs/RELEASING.md`. A PR that changes behavior without touching docs is
incomplete.
