# E2. Server-Sent Events

Status: done
Depends on: E0, E1
Read first: [architecture.md § UI](../../architecture.md#ui-iteration-2), ADR for live events (E0)

## Goal

A live connection that pushes each `LiveEvent` to the browser as it happens.

## Scope

- `GET /api/events` (behind the E1 auth middleware) using Hono's `streamSSE`: one SSE message per `LiveEvent` (`event: <type>`, `data: <json>`), a comment heartbeat every 15 s, unsubscribe on disconnect.
- `POST /api/messages` emits `message_queued` so the page sees its own post at once.
- `GET /api/agents` adds `state` (`idle` | `thinking` | `error`) from the server's current view of events.

## Acceptance

- [x] Test: open `/api/events` via `app.request()`, post a message, run one FakeModel turn, read the stream until `turn_finished`; events arrive in E0's order.
- [x] Test: closing the stream unsubscribes (subscriber count back to 0).
- [x] Test: without the token `/api/events` is 401.

## ADRs to write

None expected beyond E0's (heartbeat interval and event names are recorded in the E0 ADR or here as "As built").

## As built

- `src/server/sse.ts` (`liveEvents`, `HEARTBEAT_MS = 15_000`). The stream starts with a `: connected` comment; heartbeats are `: ping` comments. Writes are chained so events keep emit order; a failed write aborts the stream.
- The abort listener is registered before the first write: a client that disconnects during it would otherwise never unsubscribe (found by the test).
- `createApp` creates its own `EventBus` when none is given, and keeps a per-agent state map from `stateAfter`; `GET /api/agents` returns `state` (default `idle`).
- `FakeModel` scripts may return a promise, so a test can hold a turn open and see `thinking`.
- Tests: `test/sse.test.ts` (order of a posted message and its turn, unsubscribe on disconnect, 401, thinking → idle).
- Manual over a real socket with the real model: `curl -N /api/events` while posting received all 16 events of the planner → writer → planner chain, ending with `turn_finished` carrying `Final: ...`.
- No new ADR: event names and order are in ADR 0017, access rules in ADR 0018.

## Out of scope

Event replay, `Last-Event-ID`, per-thread filtering on the server (the page filters).
