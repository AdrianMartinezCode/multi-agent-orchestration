# 0006. Prolog via swipl-wasm, deferred to iteration 4 behind the same gate interface

- Status: accepted
- Date: 2026-12-01

## Context

Permissions, routing and delegation are better expressed as rules than prompts: deterministic, explainable, editable without code. Options were SWI-Prolog via swipl-wasm, Tau Prolog (pure JS, slower), a Datalog library, or a TypeScript rule table.

## Decision

Use SWI-Prolog through swipl-wasm, embedded in the Node process (standard `.pl` syntax, no separate service). It arrives in iteration 4. Until then the gate is a TypeScript function with the same interface (`gate(action) -> { decision, rule }`), so the switch does not change callers. Facts are derived from agent frontmatter (`can_message`, `subscribes`, `route`).

## Consequences

- Gate tests written in iteration 1 must pass unchanged against the Prolog gate.
- Enables recursive queries (for example, reachability between agents).
- `rules/` stays read-only to agents.
- swipl-wasm adds load time and bundle size; acceptable for a local server.
