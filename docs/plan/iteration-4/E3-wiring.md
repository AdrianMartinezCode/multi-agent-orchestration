# E3. Wiring, reload, reachability

Status: done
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

- [x] Server test: a message through the stack is decided by Prolog (a denied send shows `can_message/2`).
- [x] Reload test: changing a rules file changes the next decision; a broken file gives `rules_error/0`; fixing it restores.
- [x] `GET /api/agents` shows `reaches`.
- [x] Manual: README checklist items 2–5, notes in As built.

## ADRs to write

- [0034](../../decisions/0034-rules-folder-reload-one-gate.md): rules in `rules/*.pl`, reloaded on change, read-only to agents; one gate, TS table removed (README decisions 7–8; supersedes the rule-table part of ADR 0012).

## Out of scope

Approvals, budgets, taint, editing rules from the page.

## As built

- `src/prolog/rules.ts`: `PrologRules(engine, dir)`. `load()` compares a signature of the `*.pl` names, sizes and modification times with the last load, re-consults on a change, and throws `RulesLoadError` while the files do not load (printed once per change). `readRules` moved here from `gate.ts`.
- `createPrologGate({ rules, agents })` (was `{ engine, rulesDir, agents }` in E2) calls `rules.load()` first on every decision. `src/prolog/reach.ts`: `createReaches({ rules, agents })` returns agent → the other agents it can reach (self excluded), sorted, or `{}` while the rules fail. `src/prolog/deps.ts`: `prologDeps({ engine, rulesDir, agentsDir })` builds both.
- `loadSpecs(agentsDir)` in `src/agent.ts` reads every agent spec and leaves out folders that do not load.
- `startStack` starts the engine and takes an optional `rulesDir` (default `rules/` beside the agents folder). `createApp` requires `gate` and `reaches`; `GET /api/agents` adds `reaches` and the page card shows `reaches: …` after `can message`.
- Deleted `src/code-rules.ts` and the table and `gate` from `src/gate.ts`. Tests use the Prolog gate over `rules/` through `test/prolog.ts` (one engine per file via top-level await).
- Tests: a denied send through `startStack` is audited as `can_message/2`; reload (remove `web_allowed`, break, fix) in `test/prolog-gate.test.ts`; `reaches` in `test/server.test.ts` and `test/stack.test.ts`.
- README: a Rules section.

### Manual checklist (2026-12-01, `pnpm cli serve` on a scratch DB)

OpenRouter's free daily limit was used up and no Ollama was running, so native turns could not run. The checks used `researcher` (Claude Code, `web: true`):

- 2: researcher asked to WebSearch and to message writer. `log`: `✗ writer denied by can_message`; the audit row for WebSearch has `web_allowed/1` (`log` shows allowed calls as `✓` without the rule).
- 3: with the `web_allowed/1` clause removed from `rules/gate.pl` while serving, the next WebSearch was `denied by default_deny`. No restart.
- 4: with a syntax error appended, the next call (ToolSearch) was `denied by rules_error`; the serve output printed `rules: rules_error: … Syntax error: Unexpected end of clause` once. After restoring the file, WebSearch was allowed again.
- 5: `GET /api/agents` showed `reaches` for all four demo agents (for example coder → planner, researcher, writer) and the page has the `reaches:` meta text.
