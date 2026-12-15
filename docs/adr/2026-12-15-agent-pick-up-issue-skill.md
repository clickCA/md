# Agent pick-up-issue skill (manual merge)

**Date:** 2026-12-15 · **Status:** Accepted

## Context

Work is tracked as small, well-specified GitHub issues on the project board
(*md — Expo mobile P0 · Desktop + Web P1*), each with why / what / acceptance criteria /
testing plan / blocked-by. Agents were given the loop in prose each time ("pick up #N,
implement, open a PR, wait for CI, merge"), which invited drift — in particular agents
merging their own PRs.

## Decision

- Add a repo skill at `.agents/skills/pick-up-issue/` (the convention used by sibling
  projects). It is the canonical loop: resolve one `ready-for-agent` issue (or the next
  Todo card), claim it on the board, branch from `main`, implement per `AGENTS.md`, run
  `make check`, open a PR into `main` that closes the issue, wait for the required checks
  (Frontend, Landing, Rust), fix failures for at most three rounds — then **stop**.
- **The human merges.** The skill never merges and never enables auto-merge; it ends by
  reporting the PR and suggesting the merge command. The merge closes the issue and moves
  the board card to *Done* automatically.
- `scripts/board.sh` covers the deterministic board steps (`next`, `show`, `set`) so the
  agent does not re-derive project/field IDs each run.
