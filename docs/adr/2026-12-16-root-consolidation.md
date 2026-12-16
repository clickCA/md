# Root consolidation: `bench/` and `contracts/` move under `tools/`

**Date:** 2026-12-16 · **Status:** Accepted (supersedes the `contracts/`
placement in `2026-12-14-repository-layout.md`; `bench/` was a top-level
sibling with no placement rule of its own)

## Context

The 2026-12-14 layout gave `contracts/` a top-level folder for one file
(`tokens.json`) and `bench/` sat at the root for one file (`budget.txt`).
Both are non-shipping inputs to tooling already under `tools/`:
`tools/md-codegen` consumes the tokens, and `make bench-check` (invoked
by the nightly workflow) consumes the budget. Two top-level folders for
two single-purpose inputs widened the root without adding a consumer.

## Decision

- **`tools/contracts/` holds the hand-maintained, platform-neutral
  non-code sources** (currently `tokens.json`), generated into per-app
  files by `tools/md-codegen` as before. `make generate` /
  `make generate-check` remain the entry points and gates.
- **`tools/bench/` holds the nightly perf budget** (`budget.txt`). The
  benchmark binary stays in `core/vault-core` (`vault-cli bench`); only
  the budget file moved, so `make bench` / `make bench-check` names and
  behaviour are unchanged.
- Top-level folders go from ten to eight (`apps/`, `core/`, `docs/`,
  `packages/`, `tools/`, plus hidden `.agents/`, `.cargo/`, `.github/`).

Deliberately not moved:

- **`.cargo/`** — Cargo requires `.cargo/config.toml` at the workspace
  root; it carries the 16 KB Android page-size rustflags.
- **`.agents/`** — skill discovery path (`.agents/skills/…`).
- **`.github/`, `docs/`, `apps/`, `packages/`, `core/`** — platform,
  documentation, shipping-host, shared-package, and engine roots with
  real consumers or tooling expectations at the root.

## Consequences

- Moving between `tools/contracts/`, `tools/bench/`, and `tools/md-codegen`
  follows one folder; the token and budget inputs sit beside their
  producers/consumers under `tools/`.
- Path-watchers must follow: `.github/workflows/mobile-ci.yml` triggers
  on `tools/contracts/**` (already under its `tools/**` trigger), and
  the generated-file headers now cite `tools/contracts/tokens.json`.
- The rest of `2026-12-14-repository-layout.md` (apps/packages/core
  placement, generated outputs beside their consumer, ADR-for-new-folder
  rule) is unchanged.
