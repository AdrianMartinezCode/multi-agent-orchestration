# E3. ClaudeCodeRunner

Status: done
Depends on: E0, E1, E2
Read first: ADR [0004](../../decisions/0004-one-agent-contract.md), [0008](../../decisions/0008-claude-code-headless.md), [0014](../../decisions/0014-atomic-turn-commit.md); Claude Code docs: [headless](https://code.claude.com/docs/en/headless.md), [cli-reference](https://code.claude.com/docs/en/cli-reference.md), [sessions](https://code.claude.com/docs/en/sessions.md), [permission modes](https://code.claude.com/docs/en/permission-modes.md)

## Goal

A message to a `route: claude-code` agent runs one headless Claude Code turn in the agent's worktree, continues the thread's session, streams live events, and commits like a native turn.

## Scope

- **Probe first** (a scratch script, not committed): answer the [Things to verify](README.md#things-to-verify-in-e3) against the real CLI and record the answers in this epic's ADR before writing the runner.
- `src/claude/worktree.ts`: `ensureWorktree(agent, workspace) → path`. `git worktree add data/worktrees/<agent> -b agent/<agent>` the first time (reuse the branch if it exists), nothing after that. A `workspace` that is not a git repo is a turn failure with a clear message.
- `sessions` table (`agent`, `thread`, `session_id`, `updated_at`; primary key `agent, thread`) with `getSession` / `saveSession` on the store.
- `src/claude/args.ts`, a pure function building the command line:
  ```
  claude -p <prompt> --output-format stream-json --verbose
    [--resume <session-id>] [--model <model>]
    --append-system-prompt <agent.md body + memory + runtime notes>
    --settings <inline JSON: PreToolUse http hook → /gate, permissions.allow/deny>
    --mcp-config <inline JSON: agentbus, type http, url /mcp, Bearer header>
    --strict-mcp-config --permission-mode dontAsk [--setting-sources ...]
  ```
  The prompt is the incoming message as `[from <sender>] <body>`, like native turns. The turn token travels in an env var (`AGENT_TURN_TOKEN`) referenced by `${AGENT_TURN_TOKEN}` in the hook `headers` (with `allowedEnvVars`) and in the MCP `headers`, so it is not on the command line.
- `src/claude/stream.ts`: parses stream-json lines into what the runner needs: `session_id` (from `system/init`, and a check that agentbus is `connected` in `mcp_servers`), each `assistant` message (→ `model_call` round n, text kept), the `result` (`subtype`, `result` text, `is_error`). Unknown lines are ignored; non-JSON lines are an error.
- `src/claude/runner.ts`, `ClaudeCodeRunner implements AgentRunner`:
  1. ensure the worktree; open a turn in the `TurnRegistry`;
  2. spawn `claude` (binary path injectable, default `claude`) with cwd = worktree, read stdout line by line, emit events;
  3. on `system/init`, save the session for `(agent, thread)`;
  4. on `result` with `subtype: "success"` and exit 0: `TurnRegistry.commit(token, result)` → `done`;
  5. anything else (error subtype, non-zero exit, no `result`, spawn error, agentbus not connected, timeout): close the turn without commit, `release` with the reason → `released`;
  6. a per-turn timeout (default 15 minutes) kills the child.
  A resume that fails because the session is gone clears the saved session so the replay starts a new one.
- Test fixture `test/fixtures/fake-claude.mjs`: reads its args and env, prints a scripted stream-json sequence, and can call the hook URL and the MCP URL with the token like the real CLI, so runner tests cover the full path without Claude.

## Acceptance

- [x] Probe answers recorded in the ADR.
- [x] `args` tests: first turn has no `--resume`; second has it; token is never in argv; settings and MCP JSON parse and point at the right port.
- [x] `stream` tests over captured real output (saved from the probe) and over malformed lines.
- [x] Runner tests with the fake CLI: success commits a send made over MCP and saves the session; second message in the thread resumes it; error result, non-zero exit and timeout release with no messages enqueued; a Bash call the gate denies is audited and the fake sees the deny JSON.
- [x] Worktree test on a temp git repo: created once, reused, branch `agent/<id>`.

## ADRs to write

- One worktree per Claude Code agent (README decision 2). → [ADR 0024](../../decisions/0024-worktree-per-claude-agent.md)
- One session per agent and thread (README decision 3). → [ADR 0025](../../decisions/0025-claude-session-per-thread.md)
- `--append-system-prompt` instead of a generated `CLAUDE.md`; supersedes that part of ADR 0004 (README decision 4); update 0004's status line. → [ADR 0026](../../decisions/0026-claude-system-prompt-flag.md)
- Permissions and flags, with the probe's answers (README decision 9). → [ADR 0027](../../decisions/0027-claude-invocation-flags.md)

## As built

- Probe (real CLI 2.1.333, haiku, our real server): hook `allow` works under `dontAsk` with no `permissions.allow`; `--verbose` is required; `--setting-sources ""` keeps the user's hooks out while `--settings`/`--mcp-config` still apply; matcher `*` covers MCP tools; `--settings` deny rules apply; stdin prompt and `--resume` work. Details in ADR 0027.
- Found by the probe: agentbus tools are deferred, so Claude calls `ToolSearch` first. It is now a read-only tool (gate case added). A parent Claude Code session's `CLAUDE*` env vars are stripped from the child.
- Files: `src/claude/` (`worktree.ts`, `args.ts`, `stream.ts`, `process.ts`, `runner.ts`), `src/store/sessions.ts`; schema version 2 adds `sessions`; `Store` gains `getSession`/`saveSession`/`clearSession`.
- The prompt goes on stdin, not as an argument. The system prompt is the native `systemMessage` plus a workspace section.
- Missing-session resume returns a `result` error "No conversation found with session ID" with exit 1 and no `init`; the runner clears the session and releases.
- `--permission-prompts none` was not needed.
- Tests: `test/claude-args.test.ts` (7), `test/claude-stream.test.ts` (7, over `test/fixtures/claude-stream.jsonl`, real output with local paths removed), `test/worktree.test.ts` (3), `test/claude-runner.test.ts` (12, with `test/fixtures/fake-claude.mjs`, which calls `/gate` and `/mcp` like the real CLI). 167 passing.

## Out of scope

Wiring into `run`/`serve` and the demo agent (E4), parallel Claude turns, cleaning up worktrees, merging the agent's branch.
