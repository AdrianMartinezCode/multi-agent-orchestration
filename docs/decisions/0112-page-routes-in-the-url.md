# 0112. The page's view and selection live in the URL

- Status: accepted
- Date: 2026-12-09

## Context

The URL stayed `/` across every thread, task, agent and view, so reload, Back and a shared link lost the user's place (audit t_098c8305, finding 4). View and selection were `useState` in `App.tsx`.

## Decision

- Routes: `/threads/:id`, `/tasks/:id`, `/agents/:id` (the board with that agent's drawer), `/db/:table`; the bare forms show the view with nothing selected. `web/src/route.ts` parses and formats them; `hooks/useRoute.ts` keeps the route in state and uses the History API (`pushState`, and `replaceState` when the page itself picks a thread). The top bar tabs are real links.
- **The server falls back to `index.html`** for `GET` on those prefixes and their `:id` forms (`src/server/web.ts`, an allowlist, not a catch-all, so API, hook, MCP and asset paths are unchanged). Auth is as for `/`: the cookie is needed, and `?token=` still only works at `/`.
- A hash router was the alternative if the server could not change; it was not needed.

## Consequences

- A new view needs its prefix added in both `route.ts` and `PAGE_PREFIXES` in `web/src/server/web.ts`.
- Closing an agent's drawer goes to `/agents`, even if it was opened from a thread.
