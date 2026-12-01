# 0017. Live events: in-process, not stored, announced after commit

- Status: accepted
- Date: 2026-12-01

## Context

Iteration 2 needs a page that shows turns as they happen. The store already keeps the durable record (messages, audit rows, turn records), but only once a turn commits. A live view also wants the steps in between: which agent is thinking, each model call, each tool result.

## Decision

- **`EventBus` in `src/events.ts`**: a set of listeners, `emit(body)` stamps `at` and calls each one, `subscribe` returns an unsubscribe function. A listener that throws is ignored, so a broken subscriber never fails a turn.
- **Events:** `turn_started`, `model_call` (with round), `tool_result` (call, result text, gate decision when the call reached the gate), `message_queued`, `turn_finished` (`done` with output, `released` or `failed` with error). `NativeRunner` emits `turn_started` / `turn_finished`; `runTurn` emits the rest.
- **`message_queued` is emitted only after the transaction commits.** A turn that rolls back announces no message, so the page never shows one the store does not have. Order within a turn: `turn_started`, `model_call`, `tool_result`…, `message_queued`…, `turn_finished`.
- **Not stored, no replay.** History comes from the store (`log`); events only add what happens before the commit. A client that reconnects reloads history.
- **Agent state** comes from events through `stateAfter(event)`: `turn_started` → `thinking`, `turn_finished` → `idle` when `done`, `error` otherwise.
- **Optional:** `events` is an optional dependency of the loop. The CLI and existing tests run without it.

## Consequences

- No schema change and no write amplification; events cost nothing when nobody listens.
- A page that misses events while disconnected sees the durable rows after reloading, but not the in-between steps; acceptable for a live view.
- Events live in one process. Another process (e.g. the CLI `send` while `serve` runs) is not announced until its message's turn starts.
