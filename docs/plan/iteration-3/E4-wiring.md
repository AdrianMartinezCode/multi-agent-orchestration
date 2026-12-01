# E4. Wiring, demo agent, page

Status: done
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

- [x] Server test: `serve`-style wiring delivers a message to a claude-code agent through the fake CLI end to end (dispatcher → runner → `/gate` + `/mcp` → commit).
- [x] Manual: README checklist items 2–6, notes in As built.

## ADRs to write

- Only if wiring forces a choice not covered above (for example how `run` reaches `/gate`). → [ADR 0028](../../decisions/0028-run-starts-server-stops-children.md): `run` starts the server on a free port; shutdown stops `claude` children.

## As built

- `src/cli/stack.ts` (`startStack`) builds the server, one `EventBus`, one `TurnRegistry` and a `Dispatcher` with both runners; `serve` and `run` both use it. `run` takes the first option of the plan: the same server on a free port (`freePort()` in `src/server/start.ts`), no page URL printed. Worktrees go in `data/worktrees` next to `agents/`.
- `agents/coder` as planned, plus `model: sonnet`. Planner gained `coder` in `can_message` and a step for coder reports.
- Page: a `claude-code` badge on the card; `tool:<name>` audit rows and Claude `tool_result` events render as `coder ✓ Edit <path>` / `coder ✗ Bash denied by bash_allowed <command>`.
- Found in the manual run and fixed: Ctrl-C left the `claude` child running (it ignores the group SIGINT). The CLI entry now stops live children on SIGINT/SIGTERM (`stopAllProcesses()` in `src/claude/process.ts`).
- Added after the first manual run, so the iteration can be tested without the OpenRouter planner: `agents/researcher` (`route: claude-code`, read-only Bash, can message coder and planner); coder can reply to it.
- Found while testing with researcher and fixed:
  - The dispatcher built its agent list once at start, so an agent folder added while `serve` ran was unknown: the send was gated as allowed, then failed at dispatch. It now looks agents up on every claim.
  - `claude --resume` keeps the session's first system prompt and ignores a new `--append-system-prompt`, so a resumed coder never saw `researcher` in its `can_message`. Sessions now store a prompt hash, and a changed prompt is sent ahead of the message ([ADR 0029](../../decisions/0029-resumed-session-prompt-updates.md)).
  - Claude waited for a reply inside its turn ("no response so far"). The workspace section now says replies arrive in a later turn.
  - `log` lost the space after names longer than the column (`researcher✓`).
- WebSearch and WebFetch are denied by `default_deny`: the gate has no rule for them yet.
- Tests: `test/stack.test.ts` (planner on a `FakeModel` → coder through the fake CLI, `/gate` and `/mcp` on a real port → planner; audits, session, `/api/agents` route), `test/process.test.ts`. The runner test now uses `freePort()`. 173 passing.

### Manual checklist, real CLI (claude 2.1.333, coder on sonnet, planner on the free OpenRouter default)

Sandbox `data/sandbox` with a `greet.js` that used an undefined variable.

- **2.** `GET /api/agents` lists `coder` with `route: claude-code` (also asserted in the stack test). Pass.
- **3.** "Fix the bug in greet.js…" to planner: planner → coder; coder ran `cat`, `Read`, `Edit` and `node greet.js Ada` in `data/worktrees/coder` (branch `agent/coder`), then `send_message` to planner; planner ended with "Final: …". Pass.
- **4.** Coder, asked to run `git log --oneline`: `coder ✗ Bash denied by bash_allowed "git log --oneline"` in `log`, and Claude reported the block to planner. Pass. Note: asked through planner, coder first refused on its own because its prompt lists the allowed prefixes; it tried only when told the gate decides.
- **5.** A second task in the same thread resumed the same session; coder answered from memory that it had fixed `greet.js`. Pass.
- **6.** Ctrl-C to `serve` during a coder turn (after a `Write` and a `node` run), then `serve` again: "recovered 1 unfinished message(s)", the resumed session finished the task, and planner got exactly one message from coder. Pass. This run found the orphaned child fixed above.
- Also checked: with `--setting-sources ""` Claude sees no `CLAUDE.md` from the parent project (a control run without it did), so ADR 0027's claim holds.
- Seen, not changed: the free planner model once looped `send_message` five times until the native round cap stopped it, and later hit OpenRouter's free daily limit (429). Because the worktree sits inside this repo, `node` in it picks up the project's `package.json` (`"type": "module"`); coder adapted.
- The page was not checked in a browser here (none available); its rows come from the same audit entries the CLI shows.

## Out of scope

Approvals, Attach, editing agents from the page, cost display.
