# tools/contracts/

Hand-maintained, platform-neutral sources that generators turn into per-app
files. Nothing here is imported by shipping app code (tests read the command
fixtures below).

| Path                      | What                                                                                                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tokens.json`             | Canonical design tokens. `tools/md-codegen` generates the UI's CSS variables (`packages/ui/src/tokens.generated.css`) and the mobile app's React Native tokens (`apps/mobile/src/theme/tokens.generated.ts`).                       |
| `commands/<command>.json` | Shared command-fixture corpus (issue #160) — see below.                                                                                                                                                                              |

## Command fixtures (`commands/`)

One JSON file per command in `docs/api.md`, run by all three adapters:
`core/vault-ffi/tests/command_fixtures.rs` (through `vault_invoke`),
`apps/desktop/src-tauri/src/commands/fixtures.rs` (Tauri command functions
directly) and `apps/web/src/backend/command-fixtures.test.ts` (registered web
handlers). A field/error-code rename in any adapter fails that adapter's run.

Each fixture is `{command, dir?, setup, cases[]}`. Runners create a tiny temp
vault, apply `setup` (`makeVault`, `remoteUrl`, `notes` seeded as files,
`sync` committed state, `remotes`, `branches`, `remoteNotes` /
`secondaryRemoteNotes` feeder-seeded bare remotes), then run each case in
order. String templates substitute `$DIR` (fixture vault), `$BASE`, `$HOME`
(`$BASE/vaults`), `$REMOTE`/`$REMOTE2` (seeded bare remotes) and `$OID` /
`$OLDEST_OID` (newest/oldest commit after a synced setup).

Case expectations: `{result}` exact match, `{resultSubset}` recursive subset
(objects may omit actual keys; arrays keep exact length/order), or `{error}`
error code. Template strings `$any`, `$anyString`, `$anyNumber` and
`$glob:<pattern with *>` match by kind/pattern, so dynamic values (oids,
timestamps, `save_image` millisecond paths) do not need pinning. A case may
carry `adapters: ["ffi"|"tauri"|"web", …]`; cases default to all three and a
fixture with no case for an adapter is skipped by that adapter.

Exclusions, with the reason on the fixture itself:

- `agent_*` / `ai_*` — desktop-only: they spawn the user's coding-agent CLIs
  and stream over a Tauri `Channel`; neither other adapter has them. No
  fixture file.
- `vaults_home`, `default_vault_dir`, `vault_list`, `vault_clone` (Tauri) —
  need a Tauri `AppHandle` for the sandboxed app-data home. Covered on
  `ffi` (explicit `baseDir`/`home`) and, where the web registry has an
  analogue, `web`.
- `note_statuses`, `note_base`, `note_snapshot` (ffi) — not dispatched by
  `vault_invoke`.
- history commands (web) — the browser backend has no git history/HEAD;
  its handlers return `[]` or a typed `internal` error by design.

Run `make generate` after editing tokens. Never edit generated outputs.
