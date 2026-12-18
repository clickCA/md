---
name: create-issue
description: Creates one well-formed GitHub issue in clickCA/md using the house style (Why / What / Acceptance criteria / Testing plan / Blocked by / Context), sets triage labels and board fields, and keeps it small enough to pick up. Use when the user asks to file, open, or draft an issue, or to turn a plan or idea into issues.
---

# Create issue

File one issue that another agent can pick up without asking questions.
Repo: `clickCA/md`, board: project #3.

## Usage

- `create issue: <idea>` / `/create-issue <idea>` - draft and file it.
- `create issues from <plan>` - split the plan, one issue per vertical slice.

## 1. Choose the kind and title

- Kind: `bug`, `feature`, `spike` (a question to answer), or `epic` (a checklist, not pickable).
- Title style follows commits: `<scope>: imperative summary`, scope in the area
  vocabulary (`mobile:`, `web:`, `vault-core:`, `desktop:`, `landing:`, `docs:`, `build:`, `ci:`...).
- If a template fits, start from `.github/ISSUE_TEMPLATE/bug.md` or `feature.md`.

## 2. Fill the house structure

Every pickable issue has these sections (empty sections are dropped, never guessed):

```markdown
## Why we need this

## What we are going to do

## Acceptance criteria

- [ ] observable, verifiable outcomes

## Testing plan

commands or CI jobs that prove it

## Blocked by

None (or #N, verified still open)

## Context (verified YYYY-MM-DD)

paths, ADRs, versions you actually checked - never remembered ones
```

Rules:

- One issue = one carryable slice. Too big? Split it or make it an epic with sub-issues.
- Do not invent decisions: if the issue needs a choice, mark it `needs-info` or make it a `spike`.
- Verify every path, make target and issue number you mention against current `main`.

## 3. Labels and board

```bash
gh issue create --repo clickCA/md --title "<scope>: <summary>" --body-file /tmp/opencode/issue.md \
  --label needs-triage
```

Then triage (the triage skill owns the state machine):

- `needs-triage` -> `needs-info` / `ready-for-human` / `ready-for-agent` / `epic` / `spike`.
- Add area labels (`mobile`, `web`, `desktop`, `rust`, `engine`, `dependencies`, ...).
- Board #3: Status `Todo` for ready issues, plus Priority and Size fields.
  With the pick-up skill checked out: `.agents/skills/pick-up-issue/scripts/board.sh set N "Todo"`.

## 4. Report

Give the issue URL, the labels and board fields set, and anything deliberately
left out (blocked, needs a decision, no acceptance criterion yet).
