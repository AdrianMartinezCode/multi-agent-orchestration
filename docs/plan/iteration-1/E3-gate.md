# E3. Gate

Status: done
Depends on: E0
Read first: [architecture.md § Agent contract (gate) and § Logic programming](../../architecture.md#logic-programming), ADR [0004](../../decisions/0004-one-agent-contract.md), [0006](../../decisions/0006-prolog-swipl-wasm.md)

## Goal

The single function that decides whether an agent may perform an action, returning the rule that decided. Its tests are the contract the Prolog gate must pass unchanged in iteration 4.

## Scope

- `src/gate.ts`:

```ts
type GateInput = { agent: AgentId | "human"; action: Action; spec?: AgentSpec };
type Gate = (input: GateInput) => GateResult;   // sync now; see open question
export const gate: Gate;
```

- Rules, written as a small ordered table so each has a name matching a future Prolog predicate:

| Order | Rule name | Matches | Decision |
| --- | --- | --- | --- |
| 1 | `human_any/0` | `agent === "human"` | allow |
| 2 | `can_message/2` | `send_message` and `to` ∈ `spec.canMessage` | allow |
| 3 | `can_message/2` | `send_message` otherwise | deny |
| 4 | `remember_own/1` | `remember` | allow |
| 5 | `default_deny/0` | anything else | deny |

- The CLI and `log` render a deny as `denied by can_message` (rule name without arity), so keep names stable.
- The gate is pure: no I/O, no store access. Persisting the decision is the loop's job (E5).

## Acceptance (`test/gate.test.ts`)

Write tests as a table of `{ input, expected }` cases so the same table can drive the Prolog gate later.

- [x] planner → writer with `can_message: [writer]` → allow, `can_message/2`.
- [x] planner → writer with `can_message: []` → deny, `can_message/2`.
- [x] `remember` → allow.
- [x] human → anyone → allow, `human_any/0`.
- [x] Unknown action kind → deny, `default_deny/0`.

## Open question

The Prolog gate (swipl-wasm) will likely be async. Making `Gate` return `Promise<GateResult>` now avoids changing every caller in iteration 4. Recommendation: make it async from the start. Decide and record in the ADR.

## ADRs to write

- Rule naming convention (`name/arity` matching Prolog) and sync vs async gate signature. → [ADR 0012](../../decisions/0012-gate-async-rule-table.md)

## As built

- Gate is async (`Promise<GateResult>`), resolving the open question above.
- Contract cases are in `test/gate.cases.ts`; `test/gate.test.ts` runs them. Extra cases: self-message denied unless listed, send without a spec denied.
- `describeDecision(result)` gives the display text (`denied by can_message`) used by the loop and `log`.

## Out of scope

`ask` decisions (shape exists, no rule returns it yet), budgets, `POST /gate`, Prolog.
