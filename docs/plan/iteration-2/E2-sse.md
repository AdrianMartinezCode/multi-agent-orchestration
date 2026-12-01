# E2. Server-Sent Events

Status: not started
Depends on: E0, E1
Read first: [architecture.md § UI](../../architecture.md#ui-iteration-2), ADR for live events (E0)

## Goal

A live connection that pushes each `LiveEvent` to the browser as it happens.

## Scope

- `GET /api/events` (behind the E1 auth middleware) using Hono's `streamSSE`: one SSE message per `LiveEvent` (`event: <type>`, `data: <json>`), a comment heartbeat every 15 s, unsubscribe on disconnect.
- `POST /api/messages` emits `message_queued` so the page sees its own post at once.
- `GET /api/agents` adds `state` (`idle` | `thinking` | `error`) from the server's current view of events.

## Acceptance

- [ ] Test: open `/api/events` via `app.request()`, post a message, run one FakeModel turn, read the stream until `turn_finished`; events arrive in E0's order.
- [ ] Test: closing the stream unsubscribes (subscriber count back to 0).
- [ ] Test: without the token `/api/events` is 401.

## ADRs to write

None expected beyond E0's (heartbeat interval and event names are recorded in the E0 ADR or here as "As built").

## Out of scope

Event replay, `Last-Event-ID`, per-thread filtering on the server (the page filters).
