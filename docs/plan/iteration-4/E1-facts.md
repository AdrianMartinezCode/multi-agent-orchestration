# E1. Facts and inputs

Status: done
Depends on: E0
Read first: [README decisions 4–5](README.md), `src/gate.ts`, `src/code-rules.ts`, ADR [0022](../../decisions/0022-code-tool-rules.md), [0030](../../decisions/0030-web-opt-in.md)

## Goal

A pure function from a `GateInput` and the agent specs to the action term and facts the rules decide on.

## Scope

- `src/prolog/facts.ts`:
  - `agentFacts(specs: AgentSpec[]): Fact[]`: `agent(Id)`, `route(Id, provider|claude_code)`, `can_message(Id, To)`, `bash_prefix(Id, Prefix)` (squashed), `web(Id)`.
  - `actionTerm(input: GateInput)`: the acting agent (`human` for the human) and one of `send(To)`, `remember`, `tool(Name, Info)`, where `Info` carries only normalised values: for edit tools the resolved absolute path and the worktree (or `none`), for Bash the raw command and the squashed command, for other tools nothing.
  - The acting agent's facts come from `input.spec` (fresh this turn); the rest from the specs passed in. A spec missing for the actor gives no facts for it, so its actions fall to the deny rules, as today.
- No decisions in TypeScript: no prefix matching, no inside-the-worktree check, no compound check.

## Acceptance

- [x] Facts for the demo agents match a snapshot; `bash` prefixes are squashed; `web: false` gives no `web/1` fact.
- [x] Edit paths are resolved against the worktree (`../x` becomes absolute); a missing worktree is `none`.
- [x] Values with quotes and newlines pass through unchanged as values.

## ADRs to write

- [0032](../../decisions/0032-prolog-facts.md): TypeScript normalises, Prolog decides; facts per decision from every agent folder in one synchronous block (README decisions 4–5).

## Out of scope

Rules (E2), reading agent folders in the server (E3).

## As built

- `agentFacts(specs)` as scoped. `decisionFacts(input, specs)` puts the actor's `input.spec` first and drops the actor's on-disk spec.
- `actionTerm(input)` returns a nested list rather than a term. swipl-wasm's compound-term binding encoding (`{ $t: "t", ... }`) is undocumented, so the rules build the term with `=..`. The shapes are `[send, To]`, `[remember]`, `[tool, Name, Info]` and `[other, Kind]`. Info is `[edit, AbsPath|none, Workdir|none]`, `[bash, Raw, Squashed]` or `[none]`.
- The acting agent is not in the term; the gate passes `input.agent` (`human` for the human) as its own binding.
- Tests: `test/prolog-facts.test.ts`. This includes an inline snapshot of the demo agents' facts and a round trip through the engine (assert, `=..`).
