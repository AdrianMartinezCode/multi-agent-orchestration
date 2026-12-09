---
name: page-capture
description: "How to open the page under test with the browser capability, walk its flows and states, and keep screenshots and the accessibility snapshot as evidence. Load it at the start of every evaluation."
---
# Capturing the page

Why: evaluators that judge from a static read miss what a user meets; walk the page first, then judge (jezweb `ux-audit`, MIT; Anthropic `webapp-testing`: look, then act). Screenshot and accessibility snapshot together, because each misses what the other shows (arXiv 2403.13139).

## The page

Start it yourself with your `devserver` capability: `mcp__devserver__devserver_start` with `ui` runs `pnpm sandbox:ui {port}` in your worktree on a free port and returns the page URL (with its token) once it answers. That is the live demo page with every state seeded (threads, subconversations, a subagent, metrics, a question, an approval, failures, tasks, teams), Claude agents played by a scripted stand-in, so typing and sending cost nothing.

- **Before**: the page is built from your worktree as it is. If it has no `node_modules`, run `pnpm install --frozen-lockfile` first. For a `check`, `git checkout --detach <branch>` (and install) first, so you see the builder's branch.
- **Slow start**: the first start builds the page and can take a minute or two. When the reply says it is still starting, call `devserver_start` again; if it fails, `mcp__devserver__devserver_logs` shows why.
- **Switching branch**: `devserver_stop`, check out, `devserver_start` again.
- **Lifetime**: it stops when your turn ends, so start it, walk and capture in the same turn.

If the task gives a URL of a page already running (another repo's page, a dev server the caller started), use that instead. Your browser opens only pages on this machine (`http://localhost:…`, `http://127.0.0.1:…`). Never use the server on 7777: its agents are real and messages cost money. The token in the URL is not a finding; leave it out of your report.

## Walk

The browser starts empty every turn: plan the flows, then walk them in one turn.

- **Flows**: one per user goal in the task (for feedback, the goal the remark is about; for coverage, one per requirement group).
- **States**: empty, loading, filled, error, long text, many items; the question and approval states; selected, hover and keyboard focus.
- **Viewports**: desktop (`browser_resize` 1440×900) always; 390 px wide once for the main view (the page reflows below 1100 px).

Tools (`mcp__browser__…`): `browser_navigate` to open, `browser_snapshot` to read the structure and get element refs, `browser_click` / `browser_hover` / `browser_type` / `browser_press_key` with those refs, `browser_wait_for` text before a screenshot when content loads, `browser_take_screenshot` (`filename` `runs/ui/<task id>-<nn>-<state>.png`, relative to your working directory; `fullPage` for long views), `browser_console_messages` for errors. The reply gives each file's path: Read each one before judging.

On this page the views are buttons in the top bar (Threads, Tasks, Agents, Database), **Needs you** opens a drawer, the message box is a textarea (Enter sends), **To** is a select above it.

## Keep the evidence

List in your report each screenshot path with the state it shows, the URL without its token, the viewports, console errors if any, and any state you could not reach.
