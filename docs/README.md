# docs/

| Path | What |
| --- | --- |
| `adr/` | Architecture Decision Records — one file per decision, dated, never rewritten (supersede with a new ADR) |
| `api.md` | The UI ⇄ core contract: commands, DTOs, error codes for all shells |
| `ARCHITECTURE.md` | Layering rules + repository layout (authoritative) |
| `RUNNING.md` | How to run each app locally (ports, prereqs, troubleshooting) + product tour (§6) |
| `RELEASING.md` | Shipping checklist (promote → tag → release workflow) |
| `PRODUCT_REQUIREMENTS.md` | REL-1…REL-12 reliability guarantees gating every app |
| `TEST_STRATEGY.md`, `IMPLEMENTATION_BACKLOG.md` | Test tiers; deferred-work ledger |

Start here for decisions: the latest ADR in `adr/`. Superseded plans remain
in git history; the ADRs record what replaced them.
