# E1. Gate for Claude Code tools, `POST /gate`

Status: done
Depends on: E0
Read first: [architecture.md § Agent contract (the gate)](../../architecture.md#agent-contract), ADR [0008](../../decisions/0008-claude-code-headless.md), [0012](../../decisions/0012-gate-async-rule-table.md), [0018](../../decisions/0018-hono-server-token-cookie.md); Claude Code docs: [hooks](https://code.claude.com/docs/en/hooks.md) (PreToolUse input and `hookSpecificOutput`)

## Goal

Claude Code's tool calls go through the same gate as native tools, over HTTP, and every decision is audited with its rule.

## Scope

- `Action` gains `{ kind: "tool"; tool: string; input: Record<string, unknown> }` for Claude Code tool calls.
- New gate rules, in this order after the existing ones (each named like its future Prolog predicate):
  - `read_only_tool/1`: `Read`, `Glob`, `Grep`, `LS`, `TodoWrite` → allow.
  - `edit_in_workspace/2`: `Edit`, `Write`, `MultiEdit`, `NotebookEdit` → allow when `file_path` resolves inside the agent's worktree, else deny.
  - `bash_simple/1`: `Bash` whose command holds `;`, `&&`, `||`, `|`, `` ` ``, `$(`, `>`, `<` or a newline → deny. Keeps the next rule explainable.
  - `bash_allowed/2`: `Bash` whose command starts with an entry of the agent's `bash` list (whole words) → allow, else deny.
  - `agentbus_tool/1`: `mcp__agentbus__*` → allow (the MCP handler gates the action itself in E2).
  - everything else falls to `default_deny/0`.
  The worktree path the rule compares against is passed in the gate input (`workdir`), so the gate stays pure.
- `src/server/turns.ts`, `TurnRegistry`: `open(agent, message, workdir) → token`, `get(token)`, `close(token)`. Tokens are 32 random bytes, base64url. The registry also holds each turn's buffered sends and notes (used by E2).
- `POST /gate` in the server:
  - Auth: `Authorization: Bearer <turn token>` from the registry only. The page token is not accepted. Missing or unknown → 401. The Host/Origin checks still apply.
  - Body: the PreToolUse JSON (`tool_name`, `tool_input`, `tool_use_id`, ...). The agent comes from the token, never from the body.
  - Runs the gate, writes an `audit` row (action `tool:<name>`, args = `tool_input`, decision, rule, message id), emits a live `tool_result`-shaped event (`call` from `tool_use_id`/`tool_name`/`tool_input`, `result` = the decision text, `decision`).
  - Replies `200 {"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"|"deny","permissionDecisionReason":"denied by bash_allowed"}}`. A gate `ask` is answered as `deny` with "needs approval (approvals arrive in iteration 5)".
- `log` and the page already show audit rows; check a `tool:Bash` deny reads well (`coder ✗ Bash describeDecision "git push"`), adjusting `formatLogRow` if needed.

## Acceptance

- [x] Gate unit tests for every new rule, including a path escaping the worktree (`../`), a symlink-free absolute path outside it, a compound Bash command, and a prefix that is not a whole word (`git` allowed must not allow `gitk`).
- [x] `POST /gate` tests with hook-shaped bodies: allow, deny with rule in the reason, audit row written, event emitted, page token → 401, closed turn token → 401, foreign Host → 403.
- [x] Native gate tests pass unchanged.

## ADRs to write

- HTTP `PreToolUse` hook to `/gate`, fail closed, `ask` → deny for now (README decision 5). → [ADR 0021](../../decisions/0021-gate-hook-turn-tokens.md)
- Per-turn tokens (README decision 6). → [ADR 0021](../../decisions/0021-gate-hook-turn-tokens.md)
- The code-tool rules and why `bash` is an allow-list of prefixes with compound commands denied. → [ADR 0022](../../decisions/0022-code-tool-rules.md)

## As built

- Files: `src/code-rules.ts` (`CODE_RULES`, `isInside`, `matchesPrefix`), `src/turns.ts` (`TurnRegistry`, `OpenTurn`), `src/server/gate-route.ts` (`gateHook`, `ASK_REASON`), `src/token.ts` (`newToken`, `sameToken`, moved out of `server/auth.ts` so `turns.ts` does not import from the server).
- `TurnRegistry` lives in `src/` rather than `src/server/`: the Claude runner (E3) opens and closes turns, the server only reads them.
- `localAccess` takes `turnPaths`; for those paths it checks Host and Origin and leaves the token to the route.
- `bash_simple/1` denies a single `&` too (backgrounding), not only `&&`.
- Hook decisions are audited immediately, not in the turn commit (ADR 0021).
- `log` prints tool rows: `coder ✓ Edit "src/a.ts"`, `coder ✗ Bash denied by bash_allowed "git push"`. The page still renders tool rows with the old audit layout; E4 updates it.
- Tests: 19 new gate contract cases (`test/gate.cases.ts`), `test/gate-hook.test.ts` (7), `test/format.test.ts` (2). 129 passing.

## Out of scope

Approvals, path rules for `Read` outside the worktree (Claude Code's own `blockReadsOutsideWorkingDirectories` and deny rules cover it for now), the MCP endpoint (E2).
