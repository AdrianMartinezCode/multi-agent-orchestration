# 0033. Prolog gate: ordered decide/4 clauses with cuts, rule names unchanged

- Status: accepted; amended by [0037](0037-approvals-grants.md): the ordered clauses are `decide_rule/4`, wrapped by `decide/4`
- Date: 2026-12-01

## Context

Iteration 4 moves the gate from the TypeScript rule table (ADR 0012, 0022, 0030) to Prolog. The rule names (`can_message/2`, `bash_allowed/2`, ...) appear in audit rows, `log`, the page and the gate contract cases, so they must not change. The table is ordered: the first rule that applies wins, and a rule may decide `deny` itself rather than fall through. ADR 0031 gives a synchronous engine that throws on errors; ADR 0032 gives the facts and the action as a nested list.

## Decision

- **`rules/gate.pl` holds `decide(Agent, Action, Decision, Rule)`** as ordered clauses, one per old rule, in the old order: `human_any/0`, `can_message/2`, `remember_own/1`, `read_only_tool/1`, `edit_in_workspace/2`, `bash_simple/1`, `bash_allowed/2`, `web_allowed/1`, `agentbus_tool/1`, `default_deny/0`.
  - A clause that owns its action kind cuts right after the head matches and then picks `allow` or `deny` with if-then-else (for example `can_message/2` for every `send`). A clause that only sometimes applies cuts after its test (for example `bash_simple/1` only for compound commands).
  - `Rule` is a quoted atom such as `'can_message/2'`, so it reaches TypeScript as the same string as before.
  - `action_term/2` turns the nested list from ADR 0032 into a term (`send(To)`, `remember`, `tool(Name, edit(Path, Dir))`, ...) with `=..`.
  - The fact predicates are declared `dynamic`, so a rule over a fact with no clauses fails rather than throws.
- **Helpers in Prolog, same meaning as before:**
  - Bash prefix: the squashed command equals the prefix or starts with the prefix plus a space (whole words); an empty command is never allowed.
  - Compound shell syntax: any of `;`, `&`, `|`, a backtick, `<`, `>` or a newline, or `$(`, in the raw command.
  - Inside the worktree: the resolved path equals the worktree or starts with the worktree plus `/`. A missing path or worktree (`none`) is outside.
- **`rules/reach.pl` holds `reachable(From, To)`**: one or more `can_message/2` hops, with a visited list so it terminates on cycles.
- **`createPrologGate({ engine, rulesDir, agents })`** in `src/prolog/gate.ts` returns the existing `Gate` type. It consults every `*.pl` in `rulesDir` (sorted) once when created. Each decision asserts `decisionFacts(input, agents())` and runs `action_term(L, Action), decide(Agent, Action, D, R)` in one synchronous block.
- **Fail closed:** a rules file that did not load, a thrown error, a query that fails, or an answer whose decision is not `allow`, `deny` or `ask` gives `deny` with `rules_error/0`, and the error goes to stderr.
- The contract cases in `test/gate.cases.ts` run against both gates until E3 deletes the TypeScript table.

## Consequences

- Callers, `log`, the page and the contract cases see no change.
- Clause order is meaning: a new rule must go in the right place, and a clause that cuts on its head shadows every later clause for that action kind.
- Rules files are read once at creation; reloading on change is E3.
- A load error is printed on every decision until E3 adds once-per-change reporting.
