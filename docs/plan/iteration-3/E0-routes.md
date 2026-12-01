# E0. Routes and the AgentRunner seam

Status: planned
Depends on: none
Read first: [architecture.md § Agent contract, § Agent definition](../../architecture.md#agent-contract), ADR [0004](../../decisions/0004-one-agent-contract.md), [0011](../../decisions/0011-agent-frontmatter-parsing.md), [0014](../../decisions/0014-atomic-turn-commit.md)

## Goal

The loop can hand a message to different kinds of runner by the agent's `route`, with the native runner as the first one. No behaviour changes for existing agents.

## Scope

- Frontmatter (`src/frontmatter.ts`):
  - `route: provider | claude-code`, default `provider`. Any other value is an `AgentConfigError`.
  - `workspace: <path>` (string, resolved from the project root). Required for `claude-code`, ignored otherwise.
  - `bash: [<command prefix>, ...]` (list of strings, default `[]`). Read here, used by the gate in E1.
  - `model` stays required for `provider`. For `claude-code` it is optional and, when set, passed to `claude --model` (e.g. `sonnet`).
- `AgentSpec` gains `route`, `workspace?`, `bash`. `model` becomes optional in the type and is checked by the native runner.
- `src/runner.ts`:
  ```ts
  interface AgentRunner {
    deliver(message: Envelope, agent: Agent): Promise<TurnOutcome>; // never throws
  }
  class Dispatcher {
    constructor(deps: { store; events?; runners: Record<Route, AgentRunner>; agents: Map<AgentId, Agent>; onTurn? })
    runOnce(): Promise<"worked" | "idle">;
    runUntilIdle(opts?): Promise<{ turns; stopped }>;
  }
  ```
  The dispatcher claims, emits `turn_started`, reads the agent's spec to pick the route, calls `deliver`, emits `turn_finished`. An unknown agent or a broken `agent.md` fails the message there (as today). A route with no runner (e.g. `claude-code` before E3) fails the message with `no runner for route 'claude-code'`.
- `NativeRunner` becomes an `AgentRunner` (only `deliver`); `runOnce`/`runUntilIdle` and the event wrapping move to `Dispatcher`. Split files as needed to keep them small.
- `GET /api/agents` adds `route`.

## Acceptance

- [ ] Existing loop, events and CLI tests pass with the `Dispatcher` in front of `NativeRunner` (test harness updated, not the assertions).
- [ ] Frontmatter tests: default route, bad route, `claude-code` without `workspace`, `claude-code` without `model` loads, `bash` must be a list of strings.
- [ ] A message to a `claude-code` agent with no runner registered ends `failed` with the route in the error.
- [ ] `GET /api/agents` shows `route`.

## ADRs to write

- `route` picks the runner; `AgentRunner.deliver` only; turns still one at a time (README decision 1).

## Out of scope

The Claude runner (E3), gate rules for `bash` (E1), parallel turns.
