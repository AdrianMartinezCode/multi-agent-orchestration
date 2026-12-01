# 0018. Server: Hono, token cookie plus Bearer, loop and server in one process

- Status: accepted
- Date: 2026-12-01

## Context

Iteration 2 adds an HTTP API and a page. The architecture left "Hono or Fastify" open, and ADR 0005 requires `127.0.0.1` only, a startup token on every request and live connection, and `Host`/`Origin` checks. The page's live connection uses `EventSource`, which cannot send custom headers. ADR 0002 wants one process writing the database.

## Decision

- **Hono** (`hono` + `@hono/node-server`). Web-standard `Request`/`Response`, a built-in SSE helper for E2, and `app.request()` lets tests run every route without opening a port. `createApp(deps)` builds the app; `listenLocal(app, port)` binds it to `127.0.0.1` only.
- **Access middleware** (`src/server/auth.ts`), on every route, in order:
  1. `Host` must be `127.0.0.1:<port>` or `localhost:<port>`, else 403 (DNS rebinding).
  2. `Origin`, when present, must be one of those, else 403.
  3. `GET /?token=<t>` with the right token sets `token` as an `HttpOnly; SameSite=Strict; Path=/` cookie and redirects (303) to `/`, so the token leaves the address bar.
  4. Everything else needs `Authorization: Bearer <t>` (scripts, `curl`) or the cookie (the page, including `EventSource`), else 401.
  Tokens are compared in constant time (SHA-256 both sides, then `timingSafeEqual`). No CORS headers are sent.
- **Token**: 32 random bytes, base64url, new on every `serve` start and printed once as a URL. Restarting invalidates old tokens and cookies.
- **`pnpm cli serve [--port 7777]`** recovers claimed messages, then runs the polling loop and the server in the same process, sharing one `EventBus`. The CLI `send` still writes SQLite directly; the loop picks the message up on its next poll.
- **REST**: `GET /api/agents` (`id`, `name`, `model`, `canMessage`, `queued`; an agent whose `agent.md` fails to load is listed with `error` instead of failing the request), `GET /api/log?thread=&limit=` (store log rows as JSON), `POST /api/messages {to, body, thread?}` → 201 `{id, thread}`, 404 unknown agent, 400 bad input. The CLI and the API share `postFromHuman`, which also rejects agent ids that are not `[\w-]+`.

## Consequences

- Anyone who can read the terminal output can use the API; that is the intended trust boundary for a local tool.
- The cookie is not `Secure` (plain HTTP on localhost); `SameSite=Strict` plus the `Origin` check cover cross-site requests.
- A fixed default port means two `serve` processes on the same port fail to start; `--port` changes it.
