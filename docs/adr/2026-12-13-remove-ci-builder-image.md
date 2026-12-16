# ADR: Remove the md-ci builder image (Rust jobs run on the host runner)

Date: 2026-12-13
Status: accepted
Scope: CI/build infra (docker/ci/, .github/workflows/docker-ci.yml, ci.yml,
nightly.yml, Makefile). Supersedes
`docs/adr/archive/2026-11-06-ci-builder-image.md`.

## Context

The `ghcr.io/clickca/md-ci` image baked Tauri v2's Linux prerequisites
(WebKitGTK 4.1, GTK 3, ayatana-appindicator, librsvg, libxdo, plus the
`patchelf`/`rpm`/`libfuse2t64` Tauri bundler tools) and the pinned Rust
toolchain, so Linux CI legs could pull a container instead of apt-ing on
every run. Its only real consumer was `legacy/tauri-app/src-tauri`.

Phase 4 deleted that shell. The `release.yml` Linux leg left the container
in the same commit and now apt-installs `libgtk-4-dev pkg-config` on the
host for the GTK 4 app (`platforms/linux`, detached from the root
workspace). But `ci.yml`'s Rust job and `nightly.yml`'s reliability job
still ran inside `md-ci` — untouched by the deletion except for a package
rename. Nothing they build needs the baked stack:

- The root workspace (`core/md-syntax`, `core/vault-core`, `core/vault-client`,
  `core/vault-ffi`, `core/vault-wasm`, `server`) has no GUI dependencies.
  Its native deps are vendored/bundled (`git2` vendored-OpenSSL, `rusqlite`
  bundled), so it needs only a C toolchain, which `ubuntu-latest` ships.
- Proof by existing practice: `native-ci.yml`'s `ffi` job already builds,
  clips, and tests `vault-ffi` + `md-server` on the plain host with no apt
  step at all.
- The baked Rust toolchain was redundant: both consumer jobs still ran
  `dtolnay/rust-toolchain@1.99.1` on top of it.

Keeping the image therefore meant maintaining a private GHCR package, a
`packages: read` grant plus `container.credentials` plumbing in two
workflows, and a third Rust version pin to keep in sync — for a stack with
zero consumers. Moving it to a separate repository would preserve exactly
that cost with no benefit.

## Decision

1. Delete `docker/ci/Dockerfile` and `.github/workflows/docker-ci.yml`
   (which built and pushed `ghcr.io/clickca/md-ci:latest`), and the
   `make docker-ci` target.
2. `ci.yml`'s Rust job and `nightly.yml`'s reliability job run directly on
   `ubuntu-latest`, like every other Linux job. The `container:` blocks,
   their `credentials:`, and the now-unneeded `packages: read` job
   permissions are removed.
3. The GTK 4 jobs keep their existing host apt step
   (`libgtk-4-dev pkg-config` in `native-ci.yml` and `release.yml`) —
   unchanged, they never used the image.
4. Docs that described the image as live (`AGENTS.md`,
   `docs/ARCHITECTURE.md`, `docs/RELEASING.md`, `docs/NATIVE_PLAN.md`,
   `tools/bench/budget.txt`, a comment in `platforms/linux/Cargo.toml`) are
   updated; the 2026-11-06 ADR is marked superseded.

## Consequences

- One fewer Rust pin to keep in sync (`rust-toolchain.toml` ↔ the
  `dtolnay/rust-toolchain` action refs). No private-package pull is needed
  for the Rust gates.
- The Linux release artifact's glibc baseline now follows the
  `ubuntu-latest` alias — which has already been true since the release
  Linux leg left the container. If an oldest-glibc guarantee is wanted
  again, pin that job to `runs-on: ubuntu-24.04` deliberately as its own
  decision.
- Nightly bench budgets were calibrated on the shared CI container; they
  keep their ~10× headroom wording for the shared runner. Revisit the
  numbers only with a recorded nightly run, per `tools/bench/budget.txt`.
- The GHCR package `ghcr.io/clickca/md-ci` is orphaned by this change.
  Deleting the package (GitHub → Packages → `md-ci` → settings) is a
  manual, out-of-repo cleanup; until then the last pushed image remains
  pullable by tokens with package access.
- If a future Linux dependency makes per-run apt genuinely slow or flaky,
  revisit a baked image via a new ADR — with the then-current stack
  (GTK 4), not a resurrection of the Tauri one.
