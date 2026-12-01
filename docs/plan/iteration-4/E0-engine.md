# E0. Prolog engine

Status: planned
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

- [ ] `start` + `consult` + `once` work on a small rules text; a failing goal returns `null`.
- [ ] An unknown predicate and a syntax error in a consulted file both throw with the Prolog message.
- [ ] A binding with quotes, parentheses and `halt` stays one atom and runs nothing.
- [ ] `assertFacts` replaces the previous facts.

## ADRs to write

- swipl-wasm pinned, one engine per process; values only through bindings; fail closed (README decisions 1–3).

## Out of scope

The rules themselves (E2), facts from agents (E1), wiring (E3).
