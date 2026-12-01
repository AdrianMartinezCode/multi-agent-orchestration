# E3. ClaudeCodeRunner

Status: planned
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

- [ ] Probe answers recorded in the ADR.
- [ ] `args` tests: first turn has no `--resume`; second has it; token is never in argv; settings and MCP JSON parse and point at the right port.
- [ ] `stream` tests over captured real output (saved from the probe) and over malformed lines.
- [ ] Runner tests with the fake CLI: success commits a send made over MCP and saves the session; second message in the thread resumes it; error result, non-zero exit and timeout release with no messages enqueued; a Bash call the gate denies is audited and the fake sees the deny JSON.
- [ ] Worktree test on a temp git repo: created once, reused, branch `agent/<id>`.

## ADRs to write

- One worktree per Claude Code agent (README decision 2).
- One session per agent and thread (README decision 3).
- `--append-system-prompt` instead of a generated `CLAUDE.md`; supersedes that part of ADR 0004 (README decision 4); update 0004's status line.
- Permissions and flags, with the probe's answers (README decision 9).

## Out of scope

Wiring into `run`/`serve` and the demo agent (E4), parallel Claude turns, cleaning up worktrees, merging the agent's branch.
