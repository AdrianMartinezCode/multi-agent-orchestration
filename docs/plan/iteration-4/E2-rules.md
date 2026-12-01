# E2. Rules and the Prolog gate

Status: planned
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

- [ ] Every case in `test/gate.cases.ts` passes against `PrologGate` with no edits to the cases.
- [ ] `reachable/2`: a chain (planner → researcher → coder), no path, and a cycle all answer correctly.
- [ ] A broken rules file gives `rules_error/0` for every input.

## ADRs to write

- Ordered `decide/4` clauses with cuts; rule names unchanged (README decision 6).

## Out of scope

Wiring into `serve`/`run`, reloading, the API field (E3).
