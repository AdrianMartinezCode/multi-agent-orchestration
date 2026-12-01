# 0021. Claude Code reaches the gate through an HTTP PreToolUse hook, with per-turn tokens

- Status: accepted; `ask` handling superseded by [0037](0037-approvals-grants.md)
- Date: 2026-12-01

## Context

ADR 0008 says a `PreToolUse` hook calls `POST /gate` for Claude Code agents. The current Claude Code docs (hooks) offer `"type": "http"` hooks: the event JSON (`tool_name`, `tool_input`, `tool_use_id`, `session_id`, `cwd`, ...) is POSTed as the body, header values may reference env vars listed in `allowedEnvVars`, and `"onFailure": "block"` blocks the call when the hook errors or times out. The reply is `hookSpecificOutput.permissionDecision` (`allow | deny | ask | defer`) with `permissionDecisionReason`, which Claude sees on a deny. A `"type": "command"` hook would need a script to start for every tool call.

The server's page token cannot go to Claude Code: it opens the whole API, and a Claude process could then post as the human or as any agent.

## Decision

- **HTTP hook, fail closed.** Claude Code runs get a `PreToolUse` hook of `"type": "http"` to `http://127.0.0.1:<port>/gate` with matcher `*` and `"onFailure": "block"` (wired in E3). `POST /gate` answers `200` with `hookSpecificOutput` `allow` or `deny` and `describeDecision(result)` as the reason (e.g. `denied by bash_allowed`). A bad body gets 400, which `onFailure: block` turns into a block.
- **`ask` is answered as `deny`** with the reason "needs approval (approvals arrive in iteration 5)". In `-p` there is nobody to answer a prompt.
- **Per-turn tokens.** A `TurnRegistry` (`src/turns.ts`) opens a turn with a fresh 32-byte token naming the agent, the message and the worktree, and closes it when the turn ends. `/gate` (and `/mcp` in E2) accept only a live turn token, compared in constant time; the page token gets 401. The token decides which agent is acting and which worktree edits must stay in; the hook body's `cwd` and `session_id` are ignored.
- **Host and Origin checks still apply** to these paths; only the page-token step is skipped for them (`localAccess({ turnPaths })`).
- **Hook decisions are audited at once**, not in the turn's commit: the tool call already ran (or was blocked) in Claude's process, whether or not the turn later commits. Each one also emits a `tool_result` live event with the decision.

## Consequences

- Claude Code's tool calls are decided by the same gate function and appear in `log`, the audit table and the page like native decisions.
- A Claude process can only act as its own agent, and only while its turn runs.
- A replayed Claude turn adds a second set of audit rows for its tool calls. That is accurate: they ran twice.
- If the server is down the hook fails and every tool call is blocked, which is the safe direction.
