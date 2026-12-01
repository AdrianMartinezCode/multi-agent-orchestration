# E2. Rules and the Prolog gate

Status: done
Depends on: E1
Read first: [README decision 6](README.md), `test/gate.cases.ts`, ADR [0012](../../decisions/0012-gate-async-rule-table.md)

## Goal

`rules/gate.pl` holds every current rule in order, and a `PrologGate` passes every gate contract case unchanged.

## Scope

- `rules/gate.pl`: `decide(Agent, Action, Decision, Rule)` clauses in today's order: `human_any/0`, `can_message/2`, `remember_own/1`, `read_only_tool/1`, `edit_in_workspace/2`, `bash_simple/1`, `bash_allowed/2`, `web_allowed/1`, `agentbus_tool/1`, `default_deny/0`. Helper predicates for the prefix match (whole words), the inside-the-worktree check (prefix of the resolved path plus `/`, or equal) and compound shell syntax.
- `rules/reach.pl`: `reachable(From, To)` over `can_message/2`, cycle safe.
- `src/prolog/gate.ts`: `createPrologGate({ engine, rulesDir, agents: () => AgentSpec[] }): Gate`. One synchronous block per call: assert facts, query `decide/4`, map the result to `GateResult`. Any error or no answer → `deny` / `rules_error/0`.
- `test/gate.test.ts` runs the contract cases against both gates while both exist.

## Acceptance

- [x] Every case in `test/gate.cases.ts` passes against `PrologGate` with no edits to the cases.
- [x] `reachable/2`: a chain (planner → researcher → coder), no path, and a cycle all answer correctly.
- [x] A broken rules file gives `rules_error/0` for every input.

## ADRs to write

- [0033](../../decisions/0033-prolog-decide-clauses.md): ordered `decide/4` clauses with cuts; rule names unchanged (README decision 6).

## Out of scope

Wiring into `serve`/`run`, reloading, the API field (E3).

## As built

- `rules/gate.pl`: `decide/4` clauses in the old order with the old names as quoted atoms. `action_term/2` builds the term from the E1 list with `=..`. Fact predicates are declared `dynamic`. Helpers: `inside/2`, `compound_shell/1`, `bash_ok/2`, `read_only_tool/1`, `web_tool/1`.
- `rules/reach.pl`: `reachable/2` with a visited list.
- `src/prolog/gate.ts`: `createPrologGate({ engine, rulesDir, agents })` consults every `*.pl` in `rulesDir` once at creation (`readRules`). Each call asserts facts and queries in one synchronous block. A load error, a thrown error, a failed query or an unknown decision gives `rules_error/0` and prints to stderr.
- Tests: `test/gate.test.ts` runs every contract case against both gates, unchanged. `test/prolog-gate.test.ts` covers `reachable/2` (chain, no path, cycle), facts for agents other than the actor, a broken rules file (`rules_error/0` for every contract input), and a failing or throwing `decide`.
- A load error prints on every decision for now; E3's reload prints it once per change.
