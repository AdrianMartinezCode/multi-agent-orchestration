# E2. Approvals on the page

Status: done
Depends on: E1
Read first: ADR [0017](../../decisions/0017-live-events.md), [0019](../../decisions/0019-single-file-page.md), `src/server/page.html`, `src/events.ts`

## Goal

The human sees what is waiting for them and decides from the page.

Kept minimal on purpose: iteration 6 replaces the single-file page with a React app, so this epic adds a plain panel to `page.html` and the API and live events it needs, which iteration 6 reuses.

## Scope

- Agent state `waiting` (the architecture's "needs you"): an agent with a pending approval. `stateAfter` handles `approval_requested` and `approval_decided`; `GET /api/agents` adds `pending: number`.
- Page:
  - A "needs you" panel above the threads: one row per pending approval with agent, thread, rule, the action and its raw input (text only, never HTML), and Approve / Reject buttons (Reject asks for an optional reason).
  - Live: rows appear and disappear on `approval_requested` / `approval_decided`; the agent card shows `waiting`.
  - Loaded from `GET /api/approvals` on start and after reconnecting.
- The page script keeps the rules from ADR 0019 (no HTML from strings, CSP unchanged).

## Acceptance

- [x] Page test: the script still parses and never writes HTML from strings; the panel elements exist.
- [x] SSE test: an ask emits `approval_requested`, a decision `approval_decided`, and the agent's state goes `waiting` → `idle`.
- [ ] Manual (in E4): approve and reject from the page.

## ADRs to write

None expected; the page follows ADR 0019.

## Out of scope

Editing an action before approving, bulk approve, notifications outside the page, styling beyond the current page, any React or build step (iteration 6).

## As built

- **`waiting` state, derived:** `shownState(state, pending)` in `src/events.ts` gives a running turn (`thinking`) first, then `waiting` while the agent has a pending approval. The plan said `stateAfter` would track it from events, but the asking turn's `turn_finished` arrives after `approval_requested` and would reset it to idle, so the state is derived on read. `GET /api/agents` adds `pending` and uses the shown state. The page derives it the same way from its approvals list.
- **Page (`src/server/page.html`):**
  - A "Needs you" section at the top of the sidebar, hidden when empty. One card per request: agent, request id, rule, what it wants to do (`Bash git status`, `send_message to writer`), the raw input as JSON text, a link to its thread, and Approve / Reject buttons. Reject uses `window.prompt` for an optional reason, and Cancel does nothing.
  - Loaded with `GET /api/approvals` on start and on reconnect. `approval_requested` / `approval_decided` add and remove cards live.
  - If a decision fails (for example it was already decided from the CLI), the error shows and the page reloads.
  - Agent cards show "needs you" for `waiting`.
  - All text still goes through `textContent`; the CSP is unchanged.
- **Tests:**
  - `test/page.test.ts`: the panel elements and the approval event listeners exist.
  - `test/approvals.test.ts`: an ask streams `approval_requested` over `/api/events`, `/api/agents` shows the agent `waiting` with `pending: 1`, a reject streams `approval_decided`, and the agent is `idle` with `pending: 0`.
  - The SSE reader moved to `test/sse-reader.ts`.
- **Not checked in a browser:** no headless browser is installed here. The script parses (page test) and was reviewed by reading. Approving and rejecting from the page is a manual check in E4.
