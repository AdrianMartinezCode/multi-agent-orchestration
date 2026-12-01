# Iteration 3 plan: Claude Code as an agent

Status: done (2026-12-01). Manual checklist (2–6) run with the real CLI; notes in [E4](E4-wiring.md#as-built).

Scope comes from [architecture.md § Iterations 2 to 5](../../architecture.md#iterations-2-to-5), [§ Agent contract](../../architecture.md#agent-contract), ADR [0004](../../decisions/0004-one-agent-contract.md) and [0008](../../decisions/0008-claude-code-headless.md). Test from the architecture: **Planner sends a coding task; Claude edits a file in a worktree and replies; a denied Bash command is blocked with its rule shown.**

The Claude Code CLI details were checked against the current docs (code.claude.com: headless, hooks, cli-reference, settings, sessions, mcp, permission modes) and the local CLI (`claude` 2.1.333) before this plan. What the docs leave open is listed under [Things to verify](#things-to-verify-in-e3) and checked first in E3.

## Epics

| # | Epic | Owns | Depends on |
| --- | --- | --- | --- |
| E0 | [Routes and the AgentRunner seam](E0-routes.md) | `route` and `workspace` in frontmatter, `AgentRunner`, `Dispatcher` | none |
| E1 | [Gate for Claude Code tools, `POST /gate`](E1-gate-endpoint.md) | tool actions, code rules, turn tokens, hook endpoint | E0 |
| E2 | [agentbus MCP endpoint](E2-agentbus.md) | `POST /mcp` with `send_message`, `remember` | E1 |
| E3 | [ClaudeCodeRunner](E3-claude-runner.md) | spawn `claude -p`, stream-json, sessions, worktrees | E0, E1, E2 |
| E4 | [Wiring, demo agent, page](E4-wiring.md) | `run`/`serve` wiring, `agents/coder`, page badge, manual checklist | E3 |

```
E0 ── E1 ── E2 ── E3 ── E4
```

A straight line: each epic needs the one before it. E1 and E2 are tested with plain HTTP requests shaped like Claude Code's, and E3 with a fake `claude` script, so only E4 needs the real CLI.

## Iteration checklist

1. [x] `pnpm test` passes: hook-shaped requests to `POST /gate` get allow/deny JSON with the rule; an MCP `send_message` is gated and committed with the turn; a fake `claude` script run by `ClaudeCodeRunner` produces a committed turn, live events, and a resumed session on the second message.
2. [x] `agents/coder` (route `claude-code`) and `planner` load; `GET /api/agents` shows `coder` with its route.
3. [x] Planner sends a coding task to coder from a human prompt; Claude edits a file in coder's worktree (`data/worktrees/coder`) and sends the result back to planner with `send_message`.
4. [x] A Bash command not allowed by coder's frontmatter is blocked; `pnpm cli log` and the page show it as `denied by bash_allowed`, and Claude reports the block.
5. [x] A second task in the same thread resumes the same Claude session (Claude remembers the first task).
6. [x] Killing `serve` mid-turn and starting it again replays the message; no duplicate messages reach planner.

| Checklist item | Proven by |
| --- | --- |
| 1 | E1, E2, E3 tests |
| 2 | E0, E4 |
| 3, 4, 5, 6 | E4 (manual, real Claude Code) |

## Cross-cutting decisions made in this plan

Each needs an ADR in the epic that first implements it.

1. **`route` in frontmatter picks the runner.** `route: provider` (default) or `route: claude-code`. A `Dispatcher` claims the next message and hands it to the runner for the agent's route. `AgentRunner` keeps the architecture's shape, trimmed to what this iteration uses: `deliver(message, agent): Promise<TurnOutcome>`. `start`/`stop`/`status` wait until a runner needs them. Turns still run **one at a time**, so a long Claude turn holds up the other agents; parallel runners are a later need. (ADR in E0.)
2. **One worktree per Claude Code agent.** Frontmatter `workspace: <path to a git repo>` (relative to the project root). The runner creates `data/worktrees/<agent>` on branch `agent/<agent>` with `git worktree add` on first use, and always runs Claude there. `data/` is already git-ignored. (ADR in E3.)
3. **One Claude session per agent and thread.** A new `sessions` table maps `(agent, thread)` to a Claude `session_id`. The first turn in a thread runs without `--resume` and saves the `session_id` from the `system/init` event; later turns pass `--resume <id>`. Same cwd every time (the worktree), so resume finds the transcript. (ADR in E3.)
4. **The system prompt goes in `--append-system-prompt`, not a generated `CLAUDE.md`.** The architecture says to generate `CLAUDE.md` with `@import`s; that writes a file into the worktree that git then sees, and `@import`s outside the working directory need an approval dialog. Appending `agent.md`'s body, memory and the runtime notes on every run reads the folder fresh each turn, like native agents. Supersedes that line of ADR 0004. (ADR in E3.)
5. **Gate via an HTTP `PreToolUse` hook, fail closed.** `--settings` passes inline JSON with a `PreToolUse` hook of `"type": "http"` to `http://127.0.0.1:<port>/gate`, matcher `*`, `"onFailure": "block"`. The server answers with `hookSpecificOutput.permissionDecision` `allow` or `deny` and `permissionDecisionReason` (e.g. `denied by bash_allowed`), which Claude sees. An `ask` from the gate becomes `deny` with the reason "needs approval (approvals arrive in iteration 5)". Not `--bare`, which turns `--settings` hooks off. (ADR in E1.)
6. **Per-turn tokens.** Each Claude run gets a fresh random token that names `(agent, message)`. It is passed to the child as an env var and sent back by both the hook (`headers` + `allowedEnvVars`) and the MCP client (`headers`). `/gate` and `/mcp` accept only a live turn token, never the page token, and the token decides which agent is acting, so Claude cannot speak for another agent. The token dies when the turn ends. (ADR in E1.)
7. **agentbus is an HTTP MCP endpoint in the server process**, `POST /mcp` (stateless streamable HTTP, `@modelcontextprotocol/sdk`). It keeps the one-writer rule and starts nothing per turn. Tools this iteration: `send_message` and `remember`, the same two native agents have, both gated. `read_inbox` is left out: each turn already gets its message as the prompt, and nothing else is in the inbox while the turn runs. (ADR in E2.)
8. **Claude's sends commit with the turn.** A `send_message` from Claude is gated and audited at call time but held in the turn's buffer; when the run ends with a `result`, one transaction enqueues the held messages, saves the turn (final `result` text) and completes the message, as for native turns (ADR 0014). A crash or failed run commits nothing, so a replay cannot duplicate messages. (ADR in E2.)
9. **Permissions: our gate decides, Claude's settings are the second layer.** Runs use `--permission-mode dontAsk` (and `--permission-prompts none` if E3 shows it is needed) so nothing ever waits for a prompt; `--settings` also lists `permissions.allow` for the tool families the gate governs, so a gate `allow` is not then auto-denied, and a small `permissions.deny` list (`git push`, reading `.env`) stays as the second layer. `--strict-mcp-config` loads only agentbus. (ADR in E3.)

## Follow-up after E4

- **Web opt-in** ([ADR 0030](../../decisions/0030-web-opt-in.md)): frontmatter `web: true` and gate rule `web_allowed/1` allow `WebSearch` and `WebFetch` for that agent; denied otherwise. Added for the `researcher` demo agent, built in the iteration-close PR.
- Findings from E4 testing, fixed in E4: orphaned `claude` children on Ctrl-C ([ADR 0028](../../decisions/0028-run-starts-server-stops-children.md)), agents added while running, and resumed sessions ignoring a new system prompt ([ADR 0029](../../decisions/0029-resumed-session-prompt-updates.md)).

## Things to verify in E3

Not stated in the docs; E3 starts with a short probe against the real CLI and records the answers in its ADR. Answered in [ADR 0027](../../decisions/0027-claude-invocation-flags.md): yes, `allow` is enough under `dontAsk` (no `permissions.allow`); `--verbose` is required; `--setting-sources ""`; `*` covers MCP tools.

- Does a `PreToolUse` `allow` let `Edit`/`Bash` run under `dontAsk`, or is `permissions.allow` needed as well?
- Is `--verbose` required with `-p --output-format stream-json`?
- Which `--setting-sources` value keeps the user's own hooks and settings out of the run while ours (from `--settings`) still apply?
- The matcher form for MCP tools (`mcp__agentbus__.*`), if `*` does not cover them.

## Working rules

Same as [iteration 1](../iteration-1/README.md#working-rules-for-every-epic): branch per epic from `main`, read the listed docs first, build only the scope, `pnpm check` before each commit, small commits (code, then ADR/docs), PR against `main`, tick acceptance boxes and add "As built" notes when done.

## Out of scope

Approvals and the "needs you" state (iteration 5), parallel turns, interactive attach, the other agentbus tools (`read_inbox`, `ask`, `reply`, `update_task`, `search_memory`, `load_skill`), skills linked into `.claude/skills/`, lifecycle hooks other than `PreToolUse`, `SessionStart`/`PreCompact` re-injection, merging the agent's branch back, cost tracking, running Claude Code with an API key.
