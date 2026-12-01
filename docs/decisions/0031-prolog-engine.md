# 0031. Prolog engine: one swipl-wasm per process, values only as bindings, fail closed

- Status: accepted
- Date: 2026-12-01

## Context

ADR 0006 chose SWI-Prolog through swipl-wasm for the gate. Iteration 4 needs a wrapper the gate can trust. A probe of `swipl-wasm` 8.3.1 found:

- Start-up takes about 110 ms. Consulting a file takes about 8 ms, and one decision about 0.07 ms.
- `prolog.query(goal, bindings)` passes JS strings as atoms and arrays as lists. A value like `x'), halt, ('` stays one atom.
- An unknown predicate does not throw: `once()` returns `{ error: true, message }`.
- A syntax error in a consulted file is printed to stderr, the clause is skipped, and the consult still succeeds.
- Query variables left unbound come back as `{ $t: "v" }` objects.

Agent folders, including memory, are written by both people and agents. Any value spliced into Prolog text could therefore inject code.

## Decision

`src/prolog/engine.ts` exposes `PrologEngine` with `start`, `consult`, `once` and `assertFacts`.

- **One engine per process.** `swipl-wasm` is pinned to exactly `8.3.1`. `start()` loads it once; `serve` and `run` create it before the first turn, and each test file shares one.
- **Values only as bindings.**
  - The goal passed to `once` is always a constant string in our code.
  - Every value from an agent, a message or a tool call goes in `bindings`.
  - `assertFacts` builds each fact inside Prolog (`F =.. [Name | Args], assertz(F)`) from a bound list. It first retracts every fact predicate asserted before.
  - `consult` writes files to the engine's virtual FS under `/rules/`. Names must match `^[\w.-]+\.pl$`, and the path is passed as a binding too.
- **Errors throw.**
  - `once` throws when swipl returns an error, returns `null` when the goal fails, and otherwise returns the bound variables (unbound ones are dropped).
  - `consult` captures swipl's stderr while it loads and throws if any line starts with `ERROR`, so a bad clause is never skipped silently.
  - Outside a consult, swipl's stderr goes to ours.
- **Fail closed.** The gate built on this engine (E2) turns any thrown error, or a `decide` query that does not succeed, into `deny` with rule `rules_error/0`.

## Consequences

- No code path builds Prolog source from runtime values; a review only needs to check that goals are string literals.
- The engine is synchronous after `start`, so a gate can retract, assert and query in one block without interleaving.
- Warnings (singleton variables, discontiguous clauses) are printed but do not fail a consult.
- Upgrading swipl-wasm means re-running the engine tests, because error shapes and the unbound-variable encoding are not documented API.
