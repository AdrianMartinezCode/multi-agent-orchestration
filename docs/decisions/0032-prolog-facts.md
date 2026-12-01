# 0032. Prolog facts: TypeScript normalises, Prolog decides; facts per decision from every agent

- Status: accepted
- Date: 2026-12-01

## Context

The Prolog gate (iteration 4) needs the request and the agents as Prolog values. ADR 0031 allows values in only as query bindings: atoms, numbers and lists. swipl-wasm can also take compound terms as `{ $t: "t", ... }` objects, but that encoding is undocumented. Some checks are easy in TypeScript and awkward in the wasm build of Prolog. The clearest case is resolving a path with `..` against a directory: the wasm build has no portable path library.

## Decision

`src/prolog/facts.ts` turns a `GateInput` and the agent specs into plain values. It makes no decisions.

- **Facts:** `agent(Id)`, `route(Id, provider | claude_code)`, `can_message(Id, To)`, `bash_prefix(Id, Prefix)` and `web(Id)`.
  - Bash prefixes have their whitespace squashed.
  - `web(Id)` exists only for `web: true`.
- **Facts per decision, from every agent.** `decisionFacts(input, specs)` takes:
  - the acting agent from `input.spec`, which is read this turn, as today;
  - every other agent from `specs`.

  An actor without a spec (the human, or a missing folder) gets no facts, so its actions fall to the deny rules. Recursive rules such as `reachable/2` need every agent, not only the actor. The gate asserts these facts and queries in one synchronous block (the engine is synchronous), so parallel `/gate` calls cannot interleave.
- **Action term, as a nested list** that the rules turn into a term with `=..`:

  | List | Meaning |
  | --- | --- |
  | `[send, To]` | `send_message` |
  | `[remember]` | `remember` |
  | `[tool, Name, Info]` | Claude Code tool call (Info below) |
  | `[other, Kind]` | an action kind the gate does not know |

  `Info` is one of:

  | Info | When |
  | --- | --- |
  | `[edit, AbsPath, Workdir]` | edit tools; either value is `none` when missing |
  | `[bash, Raw, Squashed]` | Bash; a missing command is `''` |
  | `[none]` | any other tool |
- **What TypeScript does:** it resolves edit paths and the worktree to absolute paths, and squashes whitespace.
- **What the rules do:** everything else. That includes prefix matching, the inside-the-worktree check, compound shell syntax, `can_message`, read-only and web tools, and the `human` case.

## Consequences

- The rules see only absolute, normalised paths, so a prefix check on atoms is enough for "inside the worktree".
- Paths are not resolved through symlinks, as before (ADR 0022).
- A new tool that needs a normalised value means a new `Info` shape here and a clause in the rules.
