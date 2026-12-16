# AGENTS.md — working rules for coding agents (and humans) in this repo

`md` is a personal Markdown vault: Tauri desktop and web hosts mount the shared
React UI (`packages/ui/`), Android is the Expo mobile app (`apps/mobile/`), and all domain logic lives
in the shared Rust core (`core/`), plus an Astro landing page (`apps/landing/`).
Notes are plain files; syncing is any standard git remote; conflicts become
conflict-copies.

## Command map — `make` owns orchestration

- Every canonical invocation is a Makefile target. Do not invent parallel scripts;
  add/extend a target instead, and keep it in sync with CI (`.github/workflows/`).
- **Linux CI deps**: core-only Rust jobs need no GUI/system deps beyond a C
  toolchain. The exception is the Tauri desktop (`md-desktop` is a workspace
  member): its jobs apt-install `libwebkit2gtk-4.1-dev libgtk-3-dev
  libayatana-appindicator3-dev librsvg2-dev patchelf` on the runner
  (`ci.yml`, `release.yml`). See `docs/adr/2026-12-13-remove-ci-builder-image.md`
  and `docs/adr/2026-12-14-tauri-desktop-native-android.md`.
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
- JS: pnpm only, workspace filters (`pnpm --filter @md/ui …`, `md-web`,
  `md-desktop`). Rust: cargo directly (`make test-rust` etc. wrap it). Never add
  npm/yarn scripts.

## Repository layout

- `apps/` holds only shipping hosts: `desktop` (Tauri), `web` (PWA), `mobile`
  (Expo), and `landing`. `packages/` holds JS workspace libraries with a real consumer
  (`@md/ui`, plus `@md/shared` — the DOM-free IPC contract each host registers
  its transport into); shared lint/format/tsconfig lives at the repo root.
- `core/` is the Rust engine. `tools/` holds non-shipping generators and
  release tooling (`md-codegen`), hand-maintained non-code sources
  (`tools/contracts/`, currently design tokens), and the perf budget
  (`tools/bench/`); `make` stays the only task entry point.
- Generated outputs sit beside their sole consumer and carry an `@@generated`
  header; never hand-edit them. A new top-level folder needs an ADR
  (`docs/adr/2026-12-14-repository-layout.md`, amended by
  `docs/adr/2026-12-16-root-consolidation.md`).

## Language & code rules

### Rust (`core/`, `apps/desktop/src-tauri/`)
- Edition 2024 (`core/*`, `apps/desktop/src-tauri/`) / workspace conventions in `Cargo.toml`; warnings are
  errors (`-D warnings`) — fix lints, don't `#[allow]` past them without a comment
  explaining why.
- Keep the engine UI-free: `vault-core` never imports Tauri/React concerns; UI ⇄
  core talks only through `vault-client` (stateless ops / `VaultSession`),
  documented in `docs/api.md`. Tauri commands (`apps/desktop/src-tauri`) and
  the web-mode shim delegate to `vault-client` — new application assembly
  belongs in `core/vault-client`, never in shells.
  REL-11 path containment lives in `vault-core` (`resolve_inside`) — do not
  re-implement it in adapters.
- New engine behavior ships with tests in `core/vault-core/tests/` (sync state
  machine changes: cover crash/kill convergence — see `kill_tests.rs`).
- Rustfmt is law (`cargo fmt`); keep `Cargo.lock` committed and consistent —
  `cargo tree -q >/dev/null` after any manifest edit.

### TypeScript / React (`packages/ui/`, `apps/web/`, `apps/desktop/src/`)
- TypeScript 7 (native) for `tsc`; **oxlint** for linting (`.oxlintrc.json`) — do
  not reintroduce ESLint/typescript-eslint (TS 7 has no API for it; see commit
  `99048ff`).
- Formatting: Prettier, repo defaults (`make format-js`). Run it on touched files.
- React rules of hooks: errors. `exhaustive-deps` and `set-state-in-effect` are
  **warnings with a no-growth policy** — the existing occurrences are tracked UI
  debt (see `.oxlintrc.json`); never add new ones.
- Browser tests live next to components (`*.test.tsx`, Vitest browser mode on
  Playwright Chromium). Add tests for viewer/editor behavior changes.

### Landing (`apps/landing/`)
- Astro + Tailwind; reuse `packages/ui/src/theme.css` (generated token values
  come from `tools/contracts/tokens.json`) — don't fork the design system. Rebuild
  `apps/landing/dist` (`pnpm build:landing`) whenever `apps/landing/src`
  changes; `dist` is committed on purpose.

## Git, branches, commits

- PRs into `main` only; CI must pass before merge. `main` is integration; the
  `release` branch is the shipping line (see `docs/RELEASING.md`).
- Commit style: `scope: imperative summary` — scope is the area (`web:`,
  `vault-core:`, `landing:`, `build:`, `packaging:`, `docs:`). One concern per
  commit; explain *why* in the body when it isn't obvious.
- Never commit: keystores/signing material (`*.jks`, `keystore.properties`),
  generated Android build outputs (`apps/mobile/android`), or personal note content
  (`packages/ui/src/components/quire/vaultCorpus.generated.ts` — it's gitignored;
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
  macOS, Linux (Tauri bundles + Android APK in the same workflow) → landing
  button pointer.
- Never re-point a tag while its Release run is in flight — two runs race on
  asset uploads. Cancel the old run first.
- `release.yml` builds from `github.ref_name`, never from the app version; keep
  it that way.

## Platform-specific gotchas

- **Android**: `.cargo/config.toml` forces `-Wl,-z,max-page-size=16384` on every
  Android target — 4 KB-aligned `.so` files fail to load on 16 KB-page devices.
  Do not remove it. APKs are arm64 (`make mobile-app`); the local toolchain lives in
  `~/Android/env.sh` (source it before any Gradle/Android build).
- **Windows/macOS bundles are unsigned** — installer UX notes belong in release
  notes; don't add fake signing config.
- **Landing** deploys from local `wrangler` (`wrangler login` once) to the
  `md-landing` Pages project; don't mix its deploy directory with the web
  Worker (`md-web`, `apps/desktop/wrangler.toml`).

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
