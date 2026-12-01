# E0. Live events

Status: done
Depends on: none
Read first: [architecture.md § UI](../../architecture.md#ui-iteration-2), ADR [0014](../../decisions/0014-atomic-turn-commit.md)

## Goal

The loop reports what it is doing as it happens, so a page can show agent state and a transcript that grows during a turn, not only after the commit.

## Scope

- `src/events.ts`:
  ```ts
  type LiveEvent =
    | { type: "message_queued"; message: Envelope }          // enqueued by human or a committed turn
    | { type: "turn_started"; agent: AgentId; message: Envelope }
    | { type: "model_call"; agent: AgentId; round: number }
    | { type: "tool_result"; agent: AgentId; call: ToolCall; result: string; decision?: GateResult }
    | { type: "turn_finished"; agent: AgentId; messageId: string; status: "done" | "released" | "failed"; output?: string; error?: string };
  class EventBus { emit(e: LiveEvent): void; subscribe(fn): () => void }   // each event gets `at` (ISO time)
  ```
- `runTurn` and `NativeRunner` take an optional `events` in their deps and emit the events above. `message_queued` for a turn's outgoing messages is emitted **after** the commit, never before.
- Agent state derived from events: `idle`, `thinking` (between `turn_started` and `turn_finished`), `error` (last turn released or failed). A small pure function `agentStates(events)` or a reducer the server and page can share in spirit.
- A subscriber that throws does not break the turn.

## Acceptance

- [x] FakeModel chain (planner → writer → planner) emits, in order: `turn_started`, `model_call`, `tool_result`, `model_call`, `message_queued`, `turn_finished`, then the writer's turn.
- [x] A crashed commit emits `turn_finished` with `released` and no `message_queued`.
- [x] A denied send emits `tool_result` with the deny decision and rule.
- [x] Existing loop tests pass unchanged (`events` is optional).

## ADRs to write

- Live events: in-process, not stored, emitted after commit (README decision 3). → [ADR 0017](../../decisions/0017-live-events.md)

## As built

- `src/events.ts`: `LiveEvent`, `EventBus` (`emit`, `subscribe`, `size`), `stateAfter(event)`.
- `message_queued` comes before `turn_finished`: messages are announced right after the commit, and the turn finishes after that. The acceptance order above was corrected to match.
- `tool_result` carries no `decision` for malformed calls (they never reach the gate).
- A message to an unknown agent emits only `turn_finished` with `failed`.
- `runTurn` returns `{ output }` so `turn_finished` can carry the final text.
- Tests: `test/events.test.ts`. The loop test setup moved to `test/harness.ts` (`Harness`, `crashOnNextCommit`) so both files share it.

## Out of scope

Token streaming from the model (the adapter is non-streaming), storing events, replay.
