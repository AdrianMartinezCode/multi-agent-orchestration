# Iteration 2 plan: HTTP server, live page, startup token

Status: done (2026-12-01). Browser checklist (3, 4, 6) run by hand by the project owner.

Scope comes from [architecture.md § Iterations 2 to 5](../../architecture.md#iterations-2-to-5), [§ UI](../../architecture.md#ui-iteration-2), [§ Access: local only](../../architecture.md#access-local-only) and [ADR 0005](../../decisions/0005-local-only.md). Test from the architecture: **send from the browser and watch turns stream live.**

## Epics

| # | Epic | Owns | Depends on |
| --- | --- | --- | --- |
| E0 | [Live events](E0-live-events.md) | `src/events.ts`, events from `runTurn` / `NativeRunner` | none |
| E1 | [HTTP server and access checks](E1-server.md) | `src/server/` (app, auth, REST), `cli serve` | none |
| E2 | [Server-Sent Events](E2-sse.md) | `GET /api/events` | E0, E1 |
| E3 | [Single-file page](E3-page.md) | `src/server/page.html`, manual checklist | E2 |

```
E0 ──┐
     ├── E2 ── E3
E1 ──┘
```

E0 and E1 touch separate files and can be built in either order.

## Iteration checklist

1. [x] `pnpm test` passes: requests without the token get 401, a foreign `Host` or `Origin` gets 403, `POST /api/messages` enqueues, and an SSE client receives a FakeModel turn's events in order.
2. [x] `pnpm cli serve` listens on `127.0.0.1` only and prints a URL with the token.
3. [x] Opening that URL shows `planner` and `writer` with their state.
4. [x] Posting as human from the page shows planner → writer → planner live, and the cards change state (thinking, idle) with no reload.
5. [x] `curl` with no token → 401; with `Host: evil.example` → 403.
6. [x] After a server restart the old token is rejected, and the page (opened with the new URL) reloads the transcript from the store.

| Checklist item | Proven by |
| --- | --- |
| 1 | E0, E1, E2 tests |
| 2, 5, 6 | E1 (test + manual) |
| 3, 4 | E3 (manual, real model) |

## Cross-cutting decisions made in this plan

Each needs an ADR in the epic that first implements it.

1. **Hono** for the server (`hono` + `@hono/node-server`), closing the "Hono or Fastify" open choice. Small, Web-standard `Request`/`Response`, a built-in SSE helper, and `app.request()` runs requests in tests without opening a port. (ADR in E1.)
2. **Token in a cookie for the page, `Authorization: Bearer` for scripts.** `serve` prints `http://127.0.0.1:<port>/?token=<t>`; `GET /?token=` sets an `HttpOnly; SameSite=Strict` cookie and redirects to `/`. `EventSource` cannot send headers, and a query token would sit in the address bar and history. (ADR in E1.)
3. **Live events are in-process and not stored.** An `EventBus` (typed `EventEmitter`) carries what the store does not keep: turn started, model call, tool result, turn finished. The page loads history from `GET /api/log` (the store) and then follows `GET /api/events`; on reconnect it reloads history. No event replay, no `Last-Event-ID`. (ADR in E0.)
4. **`serve` runs the loop and the server in one process**, keeping the one-writer rule. The CLI `send` still writes SQLite directly (safe under WAL); the polling loop picks the message up, and the page sees it when its turn starts. (ADR in E1.)
5. **No build step for the page.** One HTML file with inline CSS and plain JS, served as a string. No framework until a later iteration needs one. (ADR in E3.)

## Working rules

Same as [iteration 1](../iteration-1/README.md#working-rules-for-every-epic): branch per epic from `main`, read the listed docs first, build only the scope, `pnpm check` before each commit, small commits (code, then ADR/docs), PR against `main`, tick acceptance boxes and add "As built" notes when done.

## Out of scope

Approvals, Claude Code cards and Attach (iteration 3), budgets and "free requests left" on cards, agent pause/resume, editing agents from the page, topics, ask/reply, tasks, remote access, multiple browser users.
