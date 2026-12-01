# E5. Agent loop

Status: done
Depends on: E1, E2, E3, E4
Read first: [architecture.md § Iteration 1, § Context, § Persistence and recovery](../../architecture.md), ADR [0001](../../decisions/0001-own-agent-loop.md), [0002](../../decisions/0002-sqlite-durable-queue.md), [0004](../../decisions/0004-one-agent-contract.md)

## Goal

The loop that ties everything together: claim a message, build context, call the model, run its tools through the gate, commit the turn atomically, mark done. This is where checklist item 1 is proven.

## Scope

- `src/tools.ts`: `ToolSpec`s for `send_message(to, body)` and `remember(note)`, and an executor that turns a `ToolCall` into an `Action`.
- `src/loop.ts`:

```ts
class NativeRunner {               // first AgentRunner; start/stop/status can be thin for now
  constructor(deps: { store: Store; gate: Gate; models: (alias: string) => ModelAdapter; agents: Map<AgentId, Agent> });
  runOnce(): Promise<"worked" | "idle">;   // one message for any agent
  runUntilIdle(): Promise<number>;          // used by `run --once`; returns turns run
}
```

One turn:

1. `store.claimNext()`. None → `idle`.
2. `agent.load()` (fresh read, so edits apply now).
3. Build context: system prompt + memory + `store.history(agent, thread, N)` + trigger message. Include the agent's id and its `can_message` list in the system message so it knows whom it can address.
4. Call the model. Tool loop: for each tool call, build the `Action`, ask the gate, record an audit row, execute if allowed, return a tool result (`"sent"`, `"denied by can_message"`, ...) to the model. Cap the tool loop (e.g. 5 rounds) per turn.
5. Buffer effects in memory: outgoing envelopes (same `thread`, `hops + 1`, `from` = this agent), audit rows, the turn record.
6. `store.transaction`: enqueue outgoing, write audit rows, `saveTurn`, `complete`. `remember` writes its file just before the transaction, tagged with the message id.
7. On model/tool error: do not complete; record `last_error`. The message is redelivered (and eventually `failed` by E1's attempt limit).

- N for history is a constant (e.g. 20).

## Acceptance (`test/loop.test.ts`, all with `FakeModel` and a temp-file store)

- [x] Message in → FakeModel calls `send_message` → a new queued message for the target with same thread, `hops + 1`.
- [x] planner → writer → planner chain runs to idle with `runUntilIdle()` and `log` shows three messages.
- [x] Forbidden send: no message enqueued, audit row with `deny` and `can_message/2`, model gets `"denied by can_message"` as the tool result.
- [x] Crash mid-turn (FakeModel throws or test kills after model call, before commit) → reopen store, `recover()`, run again → exactly one outgoing message in total.
- [x] `remember` replayed twice for the same message id writes one memory line.
- [x] Editing the agent's `agent.md` between two turns changes the system prompt the FakeModel receives.
- [x] Tool loop cap stops a model that keeps calling tools.

## ADRs to write

- Atomic turn commit and idempotent replay (README decisions 2 and 3). → [ADR 0014](../../decisions/0014-atomic-turn-commit.md)

## Open question

Two agents that keep replying to each other never go idle, and hop limits are iteration 5. Recommendation: `runUntilIdle({ maxTurns })` with a default (e.g. 50) as a test/CLI safety stop only, not a rule. Confirm before building; otherwise it waits for iteration 5.

## As built

- Files: `src/tools.ts` (tool specs, `toAction`), `src/context.ts` (`buildContext`), `src/turn.ts` (`runTurn`), `src/loop.ts` (`NativeRunner`).
- Open question resolved: `runUntilIdle({ maxTurns })` with default 50, returning `{ turns, stopped }`.
- Failed turns call `store.release` (added in E1); unknown receivers are failed immediately.
- `NativeRunner` serves all native agents from one queue; the per-agent `AgentRunner` interface waits for iteration 3.
- `onTurn` callback reports each outcome (`done`, `released`, `failed`) for the CLI.

## Out of scope

Concurrency (one turn at a time), leases, hop/turn limits as rules, lifecycle events, compaction.
