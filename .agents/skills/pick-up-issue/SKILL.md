---
name: pick-up-issue
description: Picks up one ready-for-agent GitHub issue, implements it on a branch from main, runs make check, opens a PR into main, waits for the required CI checks, fixes failures up to three rounds, and stops before merging for human review. Use when the user asks to pick up, work on, implement, ship, or fix a specific issue, or to pick up the next ready issue.
---

# Pick up issue (manual merge)

Ship one issue end to end: implement → `make check` → PR into `main` → required CI green → **stop**.
The human merges. Never run `gh pr merge`, never enable auto-merge.

## Usage

- `pick up #122` / `/pick-up-issue 122` — a specific issue.
- `pick up next ready issue` — lowest-numbered issue with board Status = Todo.

## 1. Resolve and verify the target

- No number given: `.agents/skills/pick-up-issue/scripts/board.sh next`
- Read it fully: `gh issue view N --repo clickCA/md --json title,body,labels,state,milestone,assignees`
- **Stop and report** (do not implement) when any of these holds:
  - not labelled `ready-for-agent` (includes `ready-for-human`, `needs-triage`, `needs-info`, `epic`)
  - an issue in its **Blocked by** list is still open (verify each with `gh issue view`)
  - it is assigned to someone else, or board Status is already *In Progress*
  - the issue needs a decision, spike outcome, device, secret, or scope that is not written down
- Skim the parent epic (if linked) for context, then follow the issue's Why / What / Acceptance criteria / Testing plan.

## 2. Claim it and branch

- Require a clean tree: `git status --short` must be empty; if dirty, stop — never stash or commit the user's work.
- Claim the card: `scripts/board.sh set N "In Progress"`
- Branch from latest `main`: `git fetch origin main && git switch -c <type>/<N>-<slug> origin/main`
  (types follow commit style: `feat`, `fix`, `docs`, `build`, `refactor`, `test`, `mobile`, `vault-ffi`…).

## 3. Implement

- Follow `AGENTS.md` (make owns commands, pnpm only, TS 7 native, warnings are errors, no hand-editing generated files, never commit secrets).
- One concern per commit, subject style `<scope>: imperative summary`.
- Run the targeted tests from the issue's Testing plan while iterating, then the full gate before pushing: `make check`.
- If the work needs scope beyond the acceptance criteria, or a design choice the issue/ADR does not settle, stop and report instead of inventing one.
- Tick off acceptance criteria you verified; never weaken or delete a failing test to make CI pass.

## 4. Open the PR (do not merge)

```bash
git push -u origin <type>/<N>-<slug>
gh pr create --base main --title "<scope>: <summary>" --body "<body>"
```

PR body:

```markdown
Closes #N

## Why
<one or two lines from the issue>

## What changed
- <behavior, not a file list>

## Testing
- [ ] `make check` — result
- [ ] targeted tests from the issue — result
- [ ] not run / unverified: <say it explicitly>

Ready for human review and merge. Suggested: `gh pr merge <PR> --merge`
```

## 5. Wait for required CI

Required checks on `main`: **Frontend (lint · typecheck · test · build)**, **Landing (build · dist in sync)**, **Rust (fmt · clippy · test)**.

- `gh pr checks <PR> --watch` (allow a long timeout; do not poll in a loop).
- On failure: `gh run view <run-id> --log-failed`, fix the root cause, commit, push, re-watch.
- Maximum **3 repair rounds**. Still red after that: stop, leave the PR open, and report the failing check, the likely cause, and the log excerpt.

## 6. Stop for the human merge

When required checks are green:

- Report in the session: PR URL, checks, commits, testing performed, anything unverified, and the suggested merge command above.
- Leave the board card at *In Progress* — the merge (which closes #N via `Closes #N`) moves it to *Done* automatically.
- Do not merge, do not set dependents to Todo, do not start the next issue unless the user asks.

## Board script

`scripts/board.sh` (env overrides: `MD_PROJECT_OWNER`, `MD_PROJECT_NUMBER`, `MD_PROJECT_ID`):

- `next` — Todo issue numbers, lowest first
- `show <issue>` — title, Status, Priority, Size for one card
- `set <issue> "Todo|In Progress|Done|clear"` — move one card
