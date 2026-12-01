# Iteration 4 plan: the gate in Prolog

Status: done (2026-12-01). Manual checklist (2–5) run with `pnpm cli serve`; notes in [E3](E3-wiring.md#as-built).

Scope comes from [architecture.md § Iterations 2 to 5](../../architecture.md#iterations-2-to-5), [§ Logic programming](../../architecture.md#logic-programming) and ADR [0006](../../decisions/0006-prolog-swipl-wasm.md). Test from the architecture: **gate tests pass unchanged; a recursive reachability rule works.**

The gate today is an ordered TypeScript rule table (`src/gate.ts`, `src/code-rules.ts`, ADR 0012, 0022, 0030) whose rules are already named like Prolog predicates. This iteration moves those rules into `rules/*.pl`, run by SWI-Prolog through swipl-wasm inside the Node process. Callers do not change: `Gate` stays `(input) => Promise<GateResult>`.

## Probe done before this plan

`swipl-wasm` 8.3.1 (BSD-2-Clause, 14 MB unpacked), Node 24, in a scratch folder:

| Question | Answer |
| --- | --- |
| Start-up cost | `SWIPL({ arguments: ["-q"] })` resolves in about 110 ms; consulting a rules file written to its virtual FS takes about 8 ms. |
| Cost per decision | About 0.07 ms for retracting and asserting a handful of facts plus one `decide/4` query. |
| Values from JS | Passed as query bindings (`query("decide(A, …)", { A: "coder" })`), JS strings arrive as atoms and lists as lists. A value with quotes (`git status'), halt, ('`) stays one atom: no injection. |
| Errors | An unknown predicate does not throw: `once()` returns `{ error: true, message }`. A syntax error in a consulted file prints to stderr and skips the clause. |
| Recursion | `reachable(A, B)` over `can_message/2`, with a visited list, works and terminates on cycles. |

## Epics

| # | Epic | Owns | Depends on |
| --- | --- | --- | --- |
| E0 | [Prolog engine](E0-engine.md) | load swipl-wasm, consult rules, safe queries, fail closed | none |
| E1 | [Facts and inputs](E1-facts.md) | `GateInput` + agent specs → facts and a normalised action term | E0 |
| E2 | [Rules and the Prolog gate](E2-rules.md) | `rules/gate.pl`, `PrologGate`, contract cases pass | E1 |
| E3 | [Wiring, reload, reachability](E3-wiring.md) | Prolog gate in `serve`/`run`, rule reload, `reachable/2` in the API and page, TS rule table removed, manual checklist | E2 |

```
E0 ── E1 ── E2 ── E3
```

## Iteration checklist

1. [x] `pnpm test` passes: every case in `test/gate.cases.ts` passes unchanged against the Prolog gate; `reachable/2` answers chains and cycles.
2. [x] `pnpm cli serve` uses the Prolog gate; `log` and the page show the same rule names as before (`denied by can_message`, `denied by bash_allowed`, `allowed by web_allowed`).
3. [x] Editing `rules/gate.pl` applies on the next decision without a restart (for example, removing `web_allowed` makes researcher's `WebSearch` fall to `default_deny`).
4. [x] A syntax error in `rules/` denies every action with `rules_error` and prints the error; fixing the file restores normal decisions.
5. [x] `GET /api/agents` and the page show which agents each agent can reach, from `reachable/2`.

| Checklist item | Proven by |
| --- | --- |
| 1 | E2, E3 tests |
| 2, 3, 4, 5 | E3 (tests and a manual run) |

## Cross-cutting decisions made in this plan

Each needs an ADR in the epic that first implements it.

1. **One engine per process, loaded at start.** `swipl-wasm` pinned to an exact version. `serve` and `run` create the engine once (about 110 ms) before the first turn; tests share one per file. (ADR in E0.)
2. **Values reach Prolog only as query bindings.** No JS value is ever spliced into Prolog source text; facts are asserted with `assertz(F)` where `F` is built from bindings. Agent folders are written by people and by agents (memory), so this is the injection guard. (ADR in E0.)
3. **Fail closed.** Any engine error, a query that does not succeed, or a rules file that does not load gives `deny` with rule `rules_error/0`, and the error goes to stderr. (ADR in E0.)
4. **TypeScript normalises, Prolog decides.** TypeScript turns a `GateInput` into a plain action term and facts: absolute paths resolved against the worktree, Bash commands with whitespace squashed, `human` as the acting agent. Every decision (prefix match, inside-the-worktree, compound shell syntax, `can_message`) is made by rules. Path resolution stays in TypeScript because Prolog has no portable path library in the wasm build and getting `..` right matters more than purity. (ADR in E1.)
5. **Facts per decision, from every agent folder.** Each decision retracts and asserts the facts for all agents (`agent/1`, `route/2`, `can_message/2`, `bash_prefix/2`, `web/1`), with the acting agent's spec taken from the `GateInput` as today. Recursive rules need every agent, not only the actor. Retract, assert and query run in one synchronous block, so parallel `/gate` calls from Claude cannot interleave. (ADR in E1.)
6. **Ordered `decide/4` clauses with cuts mirror the rule table.** `decide(Agent, Action, Decision, Rule)`: the first clause that applies wins and names its rule, `default_deny/0` last. Rule names stay exactly as today, so `log`, the page and the gate contract cases do not change. (ADR in E2.)
7. **Rules live in `rules/*.pl` at the project root and reload when they change.** The gate checks the files' modification times on each decision and re-consults on a change, so edits apply on the next decision, like `agent.md`. Agents cannot edit them: Claude's edits are limited to its worktree, and native agents have no file tools. (ADR in E3.)
8. **One gate.** Once the Prolog gate passes the contract cases and is wired in, the TypeScript rule table is deleted; there is no fallback gate to drift. The contract cases stay the spec for any future gate. (ADR in E3; it supersedes the "TypeScript rule table" part of ADR 0012.)

## Working rules

Same as [iteration 1](../iteration-1/README.md#working-rules-for-every-epic): branch per epic from `main`, read the listed docs first, build only the scope, `pnpm check` before each commit, small commits (code, then ADR/docs), PR against `main`, tick acceptance boxes and add "As built" notes when done.

## Out of scope

Approvals and `ask` flows (iteration 5; rules may already return `ask`, which callers handle as today), budgets and `budget_left`, tainted threads and injection guards, hop and turn limits, routing by rules, `subscribes`/topics, per-agent `rules/` folders, editing rules from the page.
