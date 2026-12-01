# E1. HTTP server and access checks

Status: done
Depends on: none (E0 for the loop wiring in `serve`, but REST and auth do not need it)
Read first: [architecture.md § Access: local only, § Open choices](../../architecture.md#access-local-only), ADR [0005](../../decisions/0005-local-only.md), [0002](../../decisions/0002-sqlite-durable-queue.md)

## Goal

A local HTTP API that only the person at the machine can use, and a `serve` command that runs it together with the agent loop.

## Scope

- Dependencies: `hono`, `@hono/node-server`.
- `src/server/app.ts`: `createApp({ store, agentsDir, token, events? })` returns a Hono app (testable with `app.request()`).
- `src/server/auth.ts` middleware, in this order:
  1. `Host` must be `127.0.0.1:<port>` or `localhost:<port>` → else 403.
  2. If `Origin` is present it must be `http://127.0.0.1:<port>` or `http://localhost:<port>` → else 403.
  3. Token: `Authorization: Bearer <t>` or the `token` cookie, compared in constant time → else 401.
  4. `GET /?token=<t>` with the right token sets `token=<t>; HttpOnly; SameSite=Strict; Path=/` and redirects to `/`.
  No CORS headers at all.
- REST:
  - `GET /api/agents` → `[{ id, name, model, canMessage, queued }]` (load errors reported per agent, not as a 500).
  - `GET /api/log?thread=&limit=` → store log rows as JSON.
  - `POST /api/messages` `{ to, body, thread? }` → enqueues from `human`, returns `{ id, thread }`; unknown agent → 404; bad body → 400.
- `pnpm cli serve [--port 7777]`: random 32-byte token (`crypto.randomBytes`, base64url), listens on `127.0.0.1` only, runs `recover()` and the polling loop in the same process, prints the URL with the token. Ctrl-C stops both.

## Acceptance

- [x] Tests (no port): 401 without token, 401 wrong token, 403 foreign `Host`, 403 foreign `Origin`, cookie flow sets the cookie and redirects, `POST /api/messages` enqueues and `GET /api/log` returns it, unknown agent 404.
- [x] Manual: `pnpm cli serve` prints the URL; `curl` without token → 401; `curl -H "Host: evil.example"` → 403; restart → old token 401.

## ADRs to write

- Hono; token cookie plus Bearer; `serve` runs loop and server in one process (README decisions 1, 2, 4). → [ADR 0018](../../decisions/0018-hono-server-token-cookie.md)

## As built

- Files: `src/server/auth.ts` (`localAccess`, `newToken`, `sameToken`), `src/server/app.ts` (`createApp`), `src/server/start.ts` (`listenLocal`), `src/post.ts` (`postFromHuman`, shared with the CLI `send`), `src/cli/run.ts` (`run` and `serve`, moved out of `commands.ts`).
- `Store.queuedCounts()` added for the `queued` field on agents.
- `GET /` returns a placeholder text until E3.
- The Host check reads the request URL, which the Node adapter builds from the `Host` header.
- Tests: `test/server.test.ts` (12, including one over a real socket).
- Manual (port 7788): no token → 401; `Host: evil.example` → 403; Bearer → agents JSON; `POST /api/messages` → 201; the machine's LAN IP → connection refused; after restart the old token → 401.

## Out of scope

HTTPS, multiple users, rate limiting, the page itself (E3), live events (E2).
