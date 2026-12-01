# 0012. Gate: async signature, ordered rule table named like Prolog predicates

- Status: accepted; the TypeScript rule table is superseded by [0034](0034-rules-folder-reload-one-gate.md)
- Date: 2026-12-01

## Context

ADR 0004 makes the gate the only place rules are evaluated, and ADR 0006 moves it to Prolog (swipl-wasm) in iteration 4 with the iteration 1 tests passing unchanged. Two things decide whether that switch is painless: the function signature (swipl-wasm queries are likely async) and how rules and tests are named.

## Decision

- **Async:** `type Gate = (input: { agent, action, spec? }) => Promise<GateResult>`. Callers `await` it from the start, so the Prolog gate drops in without touching them.
- **Ordered rule table** in `src/gate.ts`; the first rule that returns a decision wins, otherwise `default_deny/0`. Iteration 1 rules: `human_any/0`, `can_message/2` (allow if `to` is in the agent's `can_message`, deny otherwise), `remember_own/1`.
- **Rule names are `name/arity`**, matching the predicate the Prolog version will use, and appear in every `GateResult.rule` and audit row.
- **Display text** drops the arity: `describeDecision` gives `denied by can_message`. The same text is the tool result returned to the model and the line shown by `log`.
- **The gate is pure:** no I/O, no store access. The loop records each decision in the audit table (ADR 0010).
- **Contract cases** live in `test/gate.cases.ts` as `{ name, input, expected }` data, separate from the test runner, so the Prolog gate can be run against the same table.

## Consequences

- Iteration 4 swaps one implementation behind `Gate`; callers and test cases stay.
- A spurious `await` costs nothing measurable at this scale.
- No rule returns `ask` yet; the type and display text support it for approvals (iteration 5).
