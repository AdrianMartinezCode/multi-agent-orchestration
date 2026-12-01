# E0. React app at parity

Status: done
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

- [x] Server test: `/` serves the built page with the CSP; `/assets/x.js` is served; Host and token checks still apply.
- [x] Component tests (jsdom): the board renders agents from a mocked API; a live event updates a card; approving calls `POST /api/approvals/:id`.
- [x] Manual: every view of the old page works in the new one with `pnpm cli serve`.

## ADRs to write

- [0041](../../decisions/0041-react-page-vite.md): React + Vite in `web/`, served from `dist/web/` with a strict CSP (README decision 1; supersedes 0019).

## As built

- **`web/` layout:**
  - `index.html`, `vite.config.ts` (output `../dist/web`, module-preload polyfill off), `tsconfig.json` (extends the root config, adds DOM, JSX and `vite/client`).
  - `src/wire.ts`: type-only re-exports of the server's types, plus the `AgentCard` shape.
  - `src/api.ts`: typed client.
  - `src/events.ts`: the `useLiveEvents` hook; it reloads history after a reconnect.
  - `src/model.ts`: the reducer, `threads`, `rowThread`, `shownState`.
  - `src/rows.ts`: `rowView`, `approvalWhat`, `toolSubject`.
  - `src/components/`: `AgentBoard`, `NeedsYou`, `ThreadList`, `Transcript`, `PostForm`.
  - `src/styles.css`: the old page's styles, ported.
- **Server:** `src/server/web.ts` has `webRoutes(app, dir)` and `PAGE_CSP`. `AppDeps.webDir` is optional. `page.html`, `page.ts` and `test/page.test.ts` are removed.
- **Scripts:**
  - `build:web` is new.
  - `typecheck` also runs `tsc -p web`.
  - `check` runs typecheck, lint, `build:web`, then test.
  - Vitest uses `@vitejs/plugin-react` and includes `web/test/**`.
- **Lint:** Biome sets `security.noDangerouslySetInnerHtml` to error explicitly. A probe file confirmed it fails the lint.
- **Same behaviour as the old page:** reject still asks for a reason with `window.prompt`, and Ctrl/Cmd+Enter still sends. E1 changes the input to Enter.
- **Tests:**
  - `test/web.test.ts`: CSP and headers, assets with type and caching, 404 for missing files, unknown types and path tricks, token and Host checks, the missing-build message.
  - `web/test/model.test.ts`: the reducer over a load, a turn's live events, native sends left out, approvals, a failed turn.
  - `web/test/app.test.tsx` (jsdom): board, needs-you panel and latest thread from a mocked API; live events update a card and the transcript; approve calls the API; posting goes to the selected thread; message bodies are text, not HTML.
- **Manual check (`pnpm cli serve` on a scratch DB, with curl):** the startup URL sets the cookie (303). `/` returns the built HTML with the CSP. The module script loads with the cookie and an `Origin` header. `/api/agents` answers. The page was not opened in a browser, because none is available here; clicking through every view is checklist item 2 in E5.
- `jsdom` 31 asks for Node ≥ 24.15 in its `engines` field. Tests pass on 24.14, but pnpm prints a warning.
