# 0131. Raise the dev agents' limits that slowed the feature-modules refactor

- Status: accepted
- Date: 2026-12-10

## Context

Phase 2 of the feature-modules refactor ([0130](0130-feature-contract-slots.md)) cost $12.26, and most of it was overhead from the dev agents' limits:

- the builder ran out of its $3 budget and stopped partway;
- the `test-writer` subagent hit its 25-turn limit twice, and it can't be resumed;
- `git grep` was denied, so builder and reviewer had to read whole files;
- `git mv` was denied, so files were moved with `cp` and `rm`;
- `pnpm test:e2e` was denied, so the human's session had to run it before every ship.

## Decision

Only frontmatter and the ops prompt change:

| Agent | Change |
| --- | --- |
| `builder` | `max_budget_usd` 3 → 6; `bash:` adds `git grep`, `git mv`, `pnpm test:e2e`, `pnpm build:web`, `pnpm format` |
| `builder/subagents/test-writer` | `maxTurns` 25 → 50 |
| `reviewer` | `bash:` adds `git grep`; budget stays $2 |
| `lead` | `max_budget_usd` 14 → 20 |
| `ops` | `max_budget_usd` 16 → 24; `bash:` adds `git checkout --detach`, `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm test:e2e`. Before merging an agent branch it checks that branch out detached, runs these three on it, and stops and reports if any fails (shipping step 6) |

Ops needs `git checkout --detach` (the same entry the reviewer has) to test the branch it merges: without it the checks would run on whatever its worktree holds. Its budget goes above the lead's 20 because a child task gets at most what its parent has left ([0067](0067-delegation-guards.md)), so at 16 ops could not hand the lead a full-budget change.

Nothing else changes. No rule in `rules/*.pl` is loosened: chained, piped, redirected and quoted-glob commands are still denied, and resuming a subagent with `SendMessage` is still denied.

## Consequences

- A builder task can cost up to $6, and a lead-run change up to $20. Budgets still split down delegation chains ([0067](0067-delegation-guards.md)).
- Builder and reviewer can search with `git grep` instead of reading whole files, and the builder can move files with `git mv`, so history follows the move.
- Ops runs the e2e suite before each merge, so the human's session no longer has to.
