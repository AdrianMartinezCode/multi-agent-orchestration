# E0. Prolog engine

Status: done
Depends on: none
Read first: [README probe and decisions 1–3](README.md), ADR [0006](../../decisions/0006-prolog-swipl-wasm.md), [0012](../../decisions/0012-gate-async-rule-table.md)

## Goal

A small wrapper that loads SWI-Prolog once, consults rule files, and runs queries with bindings, failing closed on any error.

## Scope

- Add `swipl-wasm` at an exact version.
- `src/prolog/engine.ts`:
  ```ts
  class PrologEngine {
    static async start(): Promise<PrologEngine>;
    consult(files: { name: string; text: string }[]): void;      // throws with the Prolog message on load errors
    once(goal: string, bindings?: Record<string, PlValue>): Bindings | null; // null when it fails; throws on error
    assertFacts(facts: Fact[]): void;                              // retract the fact predicates, then assertz each via bindings
  }
  ```
  `goal` is always a constant string in our code; values go in `bindings` only.
- Load errors: capture what swipl prints for a bad clause (stderr hook or `print_message` hook) so `consult` can throw it instead of silently skipping the clause.
- Types for the values we pass (atoms, numbers, lists).

## Acceptance

- [x] `start` + `consult` + `once` work on a small rules text; a failing goal returns `null`.
- [x] An unknown predicate and a syntax error in a consulted file both throw with the Prolog message.
- [x] A binding with quotes, parentheses and `halt` stays one atom and runs nothing.
- [x] `assertFacts` replaces the previous facts.

## ADRs to write

- [0031](../../decisions/0031-prolog-engine.md): swipl-wasm pinned, one engine per process; values only through bindings; fail closed (README decisions 1–3).

## Out of scope

The rules themselves (E2), facts from agents (E1), wiring (E3).

## As built

- `swipl-wasm` pinned to `8.3.1`. `src/prolog/engine.ts` has the API above; `PlValue` is `string | number | PlValue[]`, and a `Fact` is `{ name, args }`.
- `consult` captures swipl's stderr (the `printErr` module option) while it loads and throws on any line starting with `ERROR`. The file path is passed as a binding, and names must match `^[\w.-]+\.pl$`.
- `once` drops variables left unbound (they come back as `{ $t: "v" }`) and the `$tag`/`success` fields.
- `assertFacts` remembers every `name/arity` it has asserted and retracts all of them before asserting the new set, so a predicate missing from the new set ends up empty, not stale.
- Tests: `test/prolog-engine.test.ts`.
