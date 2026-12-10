# 0129. Chain: audit before execute, execute before metrics

- Status: accepted
- Date: 2026-12-10

## Context

ADR 0128 put `execute` before `audit` in the tool-call chain. To keep the audit row ahead of the effect, `core:execute` awaited `next()` before applying the effect. So every later step (feature execute steps, audit, metrics) ran before the effect and before `state.outcome` was set, and a metrics step could never see the outcome. 0128 left this for phase 1b.

## Decision

The stages run in this order: resolve → guards → gate → approvals → limits → budget → audit → execute → metrics (supersedes the stage order in 0128, Decision 3).

- `core:audit` writes one row per decided call, then continues. It runs before any effect, as before.
- `core:execute` applies the effect (or sets the deny outcome), then calls `next()`. Feature steps in the execute stage and all metrics steps see `state.outcome`.
- After the gate has decided, a step denies by setting `state.result` to a deny and continuing. It does not stop the chain, so the audit row records the final decision and execute skips the effect. Only steps before the gate (resolve, guards) and a path's explicit pass-through may stop the chain. Those calls are not audited, as before.
- A call that stops early, or whose effect throws, does not reach metrics.
- A feature step in the `audit` stage runs before the effect; a feature step in the `execute` stage runs after the core effect. Pick the stage by whether the step must see the effect.

## Consequences

Audit-first no longer depends on execute wrapping `next()`. Metrics can be added without changing core steps. Limits and budget steps must deny by result, not by stopping. `test/chain/order.test.ts` asserts the new order. The golden cases and the audit-order tests are unchanged.
