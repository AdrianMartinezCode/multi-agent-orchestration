# E2. Approvals on the page

Status: planned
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

- [ ] Page test: the script still parses and never writes HTML from strings; the panel elements exist.
- [ ] SSE test: an ask emits `approval_requested`, a decision `approval_decided`, and the agent's state goes `waiting` → `idle`.
- [ ] Manual (in E4): approve and reject from the page.

## ADRs to write

None expected; the page follows ADR 0019.

## Out of scope

Editing an action before approving, bulk approve, notifications outside the page, styling beyond the current page, any React or build step (iteration 6).
