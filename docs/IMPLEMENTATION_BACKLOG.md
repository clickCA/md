# Implementation Backlog — reliability plan, ordered

**Status:** Working backlog for the reliability engineering plan. Each epic closes a
named gap from `docs/TEST_STRATEGY.md` (guarantee IDs REL-*, `PRODUCT_REQUIREMENTS.md`)
and carries acceptance criteria + Definition of Done. Ordered by risk to user data,
not by effort.

## Completed epics (summary)

Full epic text is in git history; these are the shipped outcomes.

- **E1 — Atomic note writes (REL-2) ✅** — same-dir temp + fsync + rename in
  `vault::atomic_write` (`write_note`, sync materialization, `save_image`);
  crash-mid-write in `write_tests.rs`.
- **E2 — Serialize mutating sync per vault (REL-9) ✅** — per-vault mutation guard
  (`dir → mutex`) for the sync cycle and mutating git actions; note read/write and
  search stay lock-free, editing during sync never blocked.
- **E3 — Guarded note writes (REL-7) ✅** — optional `base` argument; engine refuses
  stale writes (typed `io/stale`), UI keeps the buffer and marks a conflict;
  `docs/api.md` updated in lockstep.
- **E4 — Real-git interop harness (REL-4, REL-5) ✅** — `tests/interop_tests.rs`
  drives the system `git` CLI as a foreign client both directions;
  `force-publish`/`take-remote` pinned as the only history-rewriting paths.
- **E5 — Property-based sync convergence (REL-4) ✅** — `proptest_tests.rs` over
  generated op sequences; invariants: no acknowledged save lost, re-sync
  converges, `git fsck` clean, index rebuilds to match disk.
- **E6 — Index rebuild on corruption (REL-6) ✅** — `Db::search_reset` +
  rebuild-on-error in `Vault::search`; corrupt-FTS tests in `search_tests.rs`.

## E7 — Nightly reliability tier (CI)

Gap: fault injection exists only in-test; nothing runs the expensive tiers regularly.

- **Implementation:** `nightly.yml` (schedule + manual dispatch): full Rust + browser
  suites, `bench_tests.rs` release run with comparison against a stored baseline,
  proptest with high case count (E5), soak loop (E8). Failures file an issue with the
  run link; never silent red.
- **Acceptance:** first green nightly run; baseline stored; regression thresholds
  agreed.
- **DoD:** workflow in `.github/workflows/`, badge documented in `docs/RUNNING.md` §6.

## E8 — Soak + mobile lifecycle (M3 hardening)

*Partial:* bounded soak (`tests/soak_tests.rs`, `SOAK_CYCLES`) and autosave flush on app hide (`useFlushOnHide`) are in. Nightly-scale soak and on-device process-death testing remain.

- 100 consecutive sync cycles across two clones; 10k-note workspace write→list→
  search→sync; 100 app-restart cycles (open vault, read, close) asserting journal
  sanity.
- Mobile: terminate the app during a pending 700 ms autosave and during sync
  (engine-level equivalent first via kill tests; the real-app Android e2e gate
  from `docs/adr/archive/2026-12-07-android-e2e.md` can drive the device
  side once the emulator suite grows).
- **DoD:** scripted in the nightly tier; targets recorded, not guessed.

## E9 — Docs debt (small, do with any touching commit)

- `docs/RUNNING.md` §6 tour says auto-sync "fires by itself"; `api.md`/ADR say user-triggered
  with no background sync — reconcile.
- `docs/ARCHITECTURE.md` commands table (`pnpm` names) vs Makefile targets — verify
  both list the same gates.

## Not planned (deliberate)

- **Typed `SyncState` enum refactor**: the journal already persists per-state events
  and the cycle is linear per run; the crash tests prove recovery at every state. An
  enum adds type safety but no user-visible guarantee — revisit only when a
  non-linear cycle (e.g. parallel remotes) is actually introduced.
- **More repo restructuring**: the layout is settled in `docs/ARCHITECTURE.md`
  and the repository-layout ADR; revisit only when a real boundary benefit appears.
- **Filesystem watcher**: convergence-not-instantaneity is the documented design;
  revisit only if users report staleness on desktop.
