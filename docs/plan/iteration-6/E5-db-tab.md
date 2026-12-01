# E5. Database tab and the checklist

Status: done (browser click-through left to the human)
Depends on: E0, E3, E4
Read first: [README decision 8](README.md), `src/store/schema.ts`

## Goal

The human can browse the stored data, and the whole iteration is checked by hand.

## Scope

- `GET /api/db/:table?before=<seq or time>&limit=<n>`: only the allow-listed tables, newest first, `limit` up to 200; unknown table → 404. Columns as stored; JSON columns parsed.
- A "Database" tab: table picker, rows in a table with expandable long cells, "older" paging. No edit controls.
- Manual checklist items 2–7 with `pnpm cli serve`, notes in As built.
- Iteration close: iteration README status, CLAUDE.md status, architecture row 6.

## Acceptance

- [x] API test: each allowed table returns rows newest first with paging; `sqlite_master` or an unknown name is 404; a write method is 404/405.
- [x] Component test: switching tables and paging call the API.
- [ ] Manual: README checklist items 2–7, notes in As built.

## ADRs to write

- [0046](../../decisions/0046-database-tab.md): the database tab is read-only and allow-listed (README decision 8).

## As built

- **Store:** `src/store/browse.ts` has `DB_TABLES`, `isDbTable`, `tableCounts` and `readTable`, exposed as `store.tableCounts()` and `store.readTable()`.
- **Routes:** `src/server/db-route.ts` handles `GET /api/db` and `GET /api/db/:table`. `limit` is 1–200 (default 50); `before` is a rowid. Answers: 400 for bad values, 404 for an unknown table or another method.
- **Page:**
  - `web/src/components/DatabaseTab.tsx`: table picker, grid, folded cells, "Older rows".
  - `App` has Agents / Database tabs in the header. The agents view is unchanged.
- **Tests:**
  - `test/db-route.test.ts`: counts, paging, parsed JSON, the allow-list (including `sqlite_master` and an injection-shaped name), no writes, the token.
  - `web/test/database-tab.test.tsx`: folded cells, nulls, paging, switching tables, GET only, nothing editable.
  - `web/test/app.test.tsx`: switching tabs.

### Checklist run (2026-12-01, `pnpm cli serve` on a scratch DB)

OpenRouter was still at its free daily limit, so native agents (planner, writer) could not run. The chain used the Claude agents, and there was no browser in this environment. Done here: everything checkable from the server, plus the component tests in jsdom. Items 2–7 stay unticked until the human clicks through the page.

- **1:** `pnpm check` passes (314 tests): typecheck of server and web, lint, page build, tests.
- **2 (server side):** the startup URL sets the cookie (303), and `/` serves the built page. `/api/agents`, `/api/log`, `/api/approvals`, `/api/threads` and `/api/db` answer 200 with the cookie. The views themselves are covered by `web/test/app.test.tsx` (board, needs-you approve, live events, post).
- **3, 4:** only the component tests (`markdown.test.tsx`, `composer.test.tsx`). Need the browser.
- **5 (server side):** human → coder "ask researcher when C appeared". Then coder → researcher, researcher → coder "1972 …", and coder answered with a markdown summary.
  - Graph: edges `human>coder` and `coder>researcher`, subconversation `coder~researcher` (2 messages, parent `human`).
  - `?a=coder&b=researcher` gave both directions.
  - Writing into it as the panel does (`POST /api/messages` to researcher in `c1`) got the answer "Dennis Ritchie created C at Bell Labs.", and the graph gained the edge `human>researcher`.
  - The checklist's planner → coder → researcher chain needs a native model.
- **6 (server side):** after restarting `serve`, `GET /api/agents/coder` showed 10 facts, the three rule files, the session for `c1`, and both turns with their steps (`model_call`, `tool_call/ToolSearch`, `model_call`, `tool_call/send_message`, `model_call`).
- **7 (server side):** `/api/db` counts matched the run (4 messages, 4 turns, 12 steps, ...). `messages?limit=3` gave rowids 4, 3, 2 with `next` 2, then 1 with `next` null. `POST` and `sqlite_master` gave 404.
