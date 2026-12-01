# E0. React app at parity

Status: planned
Depends on: none
Read first: [README decisions 1, 2](README.md), ADR [0017](../../decisions/0017-live-events.md), [0018](../../decisions/0018-hono-server-token-cookie.md), [0019](../../decisions/0019-single-file-page.md), `src/server/page.html`, `src/server/page.ts`, `src/server/app.ts`, `src/server/sse.ts`

## Goal

The page is a React app with a build, doing everything the single-file page does.

## Scope

- `web/`: Vite + React + TypeScript (strict), its own `tsconfig`, linted by Biome. `pnpm build:web` writes `dist/web/` (git-ignored); `pnpm check` runs it before the tests.
- Server: `/` serves `dist/web/index.html`, `/assets/*` serves hashed files with long caching; a missing build gives a 500 page that says to run `pnpm build:web`. Same headers as today (`nosniff`, `no-referrer`) and the CSP from README decision 1. Access checks unchanged.
- `web/src/api.ts`: typed client for the existing endpoints (`/api/agents`, `/api/log`, `/api/messages`, `/api/approvals`, reachability). `web/src/events.ts`: a hook over `/api/events` (SSE) with reconnect.
- Views rebuilt: agent board (cards with state, route, activity, queued count, `pending`), live transcript, post box, "Needs you" panel with approve and reject (reason), `reachable/2`.
- Lint rule: no `dangerouslySetInnerHTML`.
- Remove `page.html`, `page.ts`; README and architecture updated.

## Acceptance

- [ ] Server test: `/` serves the built page with the CSP; `/assets/x.js` is served; Host and token checks still apply.
- [ ] Component tests (jsdom): the board renders agents from a mocked API; a live event updates a card; approving calls `POST /api/approvals/:id`.
- [ ] Manual: every view of the old page works in the new one with `pnpm cli serve`.

## ADRs to write

- React + Vite in `web/`, served from `dist/web/` with a strict CSP (README decision 1; supersedes 0019).
