# E3. Single-file page

Status: done
Depends on: E2
Read first: [architecture.md § UI](../../architecture.md#ui-iteration-2), README decision 5

## Goal

The page a human uses instead of the CLI: see agents, post a message, watch the turns.

## Scope

- `src/server/page.html`, served at `GET /` (after the cookie redirect). Inline CSS and plain JS, no build, no external requests.
- Left: one card per agent (name, model, state, queued count). State updates from events.
- Right: threads list (newest first) and the selected thread's transcript, same content as `cli log` (messages, denied actions, memory notes, final outputs), plus a "planner is thinking…" line during a turn.
- Bottom: post box (agent select, text, optional thread: default the selected thread, or a new one).
- Loads `GET /api/agents` and `GET /api/log`, then follows `GET /api/events`; reloads history after a reconnect.
- Text is inserted with `textContent`, never `innerHTML` (agent output is untrusted).
- README quick start gets a "Web page" section.

## Acceptance (manual, real model; record in the PR)

- [x] Checklist 3: cards for planner and writer with state.
- [x] Checklist 4: post from the page → planner → writer → planner appears live; cards go thinking → idle with no reload.
- [x] Checklist 6: restart `serve`, open the new URL → transcript reloaded from the store; the old URL's token is rejected.
- [x] All iteration 2 checklist boxes ticked in this plan's README and in `architecture.md`.

## ADRs to write

- Single-file page with no build step (README decision 5). → [ADR 0019](../../decisions/0019-single-file-page.md)

## As built

- `src/server/page.html` (the page), `src/server/page.ts` (reads it once, builds the CSP from hashes of its inline blocks). `GET /` serves it with that CSP, `nosniff` and `no-referrer`.
- Live events become rows of the same shape as `/api/log` rows; failed or released turns show as a red line. "New thread" in the sidebar posts without a thread id; the server picks one and the page selects it.
- Ctrl+Enter sends.
- Tests: `test/page.test.ts` (served behind the token, CSP hash matches the script and no `unsafe-inline`, the script parses, no `innerHTML`, no external `src`/`href`).
- Checked over a socket: `/?token=` → 303 with the cookie → `/` returns the page with the CSP. No headless browser on the build machine; checklist 3, 4 and 6 were run by hand in a browser by the project owner and passed.

## Out of scope

Styling beyond readable, dark mode, editing agents, approvals, markdown rendering (plain text with line breaks is enough).
