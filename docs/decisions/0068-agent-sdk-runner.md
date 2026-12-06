# 0068. Claude agents can run through the Agent SDK (`runner: sdk`)

- Status: accepted
- Date: 2026-12-06

## Context

[ADR 0063](0063-standalone-agents-and-external-orchestrators.md) moves Claude-backed agents to the Agent SDK's `query()`: it reports subagent activity, takes the gate as an in-process `PreToolUse` callback, and stops a run at `maxBudgetUsd`. Today each turn is `claude -p --resume` with stream-json output ([0008](0008-claude-code-headless.md), [0027](0027-claude-invocation-flags.md)) and the gate is an HTTP hook ([0021](0021-gate-hook-turn-tokens.md)). Both runners must keep the same worktrees, sessions, prompts, agentbus, held sends and steps, so switching is safe and can be tried agent by agent.

## Decision

- **`@anthropic-ai/claude-agent-sdk` pinned at 0.3.337** (exact version). Option names were read from its `sdk.d.ts`; re-check on upgrade.
- **`runner: sdk` in `agent.md`** runs a `route: claude-code` agent through `ClaudeSdkRunner`; unset or `runner: cli` keeps `claude -p`. A `ClaudeRunnerSwitch` behind the dispatcher's `claude-code` route picks per turn, so the key applies on the next turn.
- **Same turn, SDK options.** The CLI flags map one to one: `cwd` (the worktree), `resume` or `systemPrompt: { type: "preset", preset: "claude_code", append }` ([0026](0026-claude-system-prompt-flag.md), [0029](0029-resumed-session-prompt-updates.md)), `model`, `effort`, `forwardSubagentText` for `subagents: true`, `settingSources: []`, `settings.permissions.deny`, `mcpServers.agentbus` over HTTP with the per-turn token, `strictMcpConfig`, `permissionMode: "dontAsk"`, `env` without the parent session's variables, and `pathToClaudeCodeExecutable` from `--claude-bin`.
- **The gate in-process.** `PreToolUse` is a callback with `onFailure: "block"` (fail closed). It calls `decideToolUse`, the code `POST /gate` now also uses, so decisions, audit, approvals, steps and live events are identical; a subagent's call carries `agent_id` as before ([0048](0048-claude-subagents.md)).
- **One event handler.** The SDK yields the same objects as stream-json lines, so `parseLine` splits into JSON parsing and `parseMessage`, and both runners feed `TurnStream` (session, model calls, metrics, subagent parents). It also turns `task_started` and `task_notification` in a task's thread into `subagent.started` and `subagent.done` task events ([0064](0064-task-store-event-log.md)), for both runners.
- **Budgets.** In a task's thread the run gets `maxBudgetUsd` = the task's budget minus its cost ([0067](0067-delegation-guards.md)). A run that stops with `error_max_budget_usd` fails its message rather than releasing it, since a retry would spend more of a budget that is gone.
- **Stops.** Cancel ([0058](0058-cancel-thread.md)), the turn timeout and a disconnected agentbus abort the SDK's `AbortController`; the turn releases like the CLI runner's.
- **The CLI runner stays the default** until a real `runner: sdk` run has been checked; a later ADR removes it and supersedes 0008 and 0027.

## Consequences

- Agents can move to the SDK one at a time by adding `runner: sdk`.
- Memory and CPU of the `claude` process are not sampled for SDK runs (the SDK does not expose its pid without taking over spawning); the other metrics come from the same events.
- `scripts/demo-claude.mjs` (`pnpm sandbox:live`) speaks stream-json for the CLI runner only; SDK runs need the real `claude`.
- Tests drive the runner with a fake `query()`. A real two-turn run (2026-12-06, Claude Code 2.1.335) confirmed the options: the in-process hook allowed and denied Bash, the session resumed, and agentbus tools worked.
