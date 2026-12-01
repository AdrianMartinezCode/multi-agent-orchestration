# E3. Wiring, reload, reachability

Status: planned
Depends on: E2
Read first: [README checklist and decisions 7–8](README.md), `src/cli/stack.ts`, `src/server/app.ts`

## Goal

`serve` and `run` decide with Prolog, rule edits apply without a restart, the page shows reachability, and the TypeScript rule table is gone.

## Scope

- `startStack` starts the engine and builds the Prolog gate; the native runner, `/gate` and agentbus all use it. Agent specs for facts come from the agents folder on each decision.
- Reload: on each decision, compare the modification times of `rules/*.pl` with the last load and re-consult on a change. A load error makes every decision `rules_error/0` until the files load again; the error prints once per change.
- `GET /api/agents` adds `reaches: AgentId[]` from `reachable/2`; the page card shows it in the meta line.
- Delete the rule table from `src/gate.ts` and `src/code-rules.ts` (keep the `Gate` type, `describeDecision`, helpers still used). Tests that used the TS gate use the Prolog gate.
- README: the `rules/` folder, how to edit it, what `rules_error` means.
- Manual checklist items 2–5 with `pnpm cli serve`.

## Acceptance

- [ ] Server test: a message through the stack is decided by Prolog (a denied send shows `can_message/2`).
- [ ] Reload test: changing a rules file changes the next decision; a broken file gives `rules_error/0`; fixing it restores.
- [ ] `GET /api/agents` shows `reaches`.
- [ ] Manual: README checklist items 2–5, notes in As built.

## ADRs to write

- Rules in `rules/*.pl`, reloaded on change, read-only to agents; one gate, TS table removed (README decisions 7–8; supersedes the rule-table part of ADR 0012).

## Out of scope

Approvals, budgets, taint, editing rules from the page.
