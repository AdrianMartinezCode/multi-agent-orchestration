# E4. Wiring, demo agent, page

Status: planned
Depends on: E3
Read first: [README checklist](README.md#iteration-checklist), ADR [0018](../../decisions/0018-hono-server-token-cookie.md), [0019](../../decisions/0019-single-file-page.md)

## Goal

`pnpm cli serve` runs native and Claude Code agents together, and the iteration checklist passes with the real CLI.

## Scope

- `serve` builds the `Dispatcher` with both runners; the `ClaudeCodeRunner` gets the server's port and the shared `TurnRegistry`.
- `run` also needs `/gate` and `/mcp` for Claude turns: it starts the same app on `127.0.0.1` with an OS-assigned port and does not print a page URL. (If this proves awkward, `run` fails Claude messages with "use serve" instead; record which in the As built notes.)
- Demo agents:
  - `agents/coder/agent.md`: `route: claude-code`, `workspace: data/sandbox`, `can_message: [planner]`, `bash: [ls, cat, git status, git diff, node, pnpm test]`. The prompt: do the coding task in the current directory, then send a short report to the sender with `send_message`.
  - `planner` gets `can_message: [writer, coder]` and a line on when to use coder.
  - README: how to create the sandbox repo (`git init data/sandbox` plus one file), that Claude Code must be installed and logged in, and that coder runs on the user's subscription.
- Page: show `route` on each card (a small `claude-code` badge) and render `tool:<name>` audit rows and `tool_result` events with the tool name and decision. No other page changes.
- Run the manual checklist (README items 2–6) with the real CLI and record what happened.

## Acceptance

- [ ] Server test: `serve`-style wiring delivers a message to a claude-code agent through the fake CLI end to end (dispatcher → runner → `/gate` + `/mcp` → commit).
- [ ] Manual: README checklist items 2–6, notes in As built.

## ADRs to write

- Only if wiring forces a choice not covered above (for example how `run` reaches `/gate`).

## Out of scope

Approvals, Attach, editing agents from the page, cost display.
