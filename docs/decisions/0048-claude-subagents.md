# 0048. Claude subagents are opt-in, gated, and part of the parent's turn

- Status: accepted
- Date: 2026-12-01

## Context

Claude Code can start subagents with its subagent tool. Until now the gate denied that tool through `default_deny/0`, and the stream parser dropped subagent lines (those with `parent_tool_use_id`). The human asked whether Claude agents can use subagents and whether the page can show them ([iteration 7](../plan/iteration-7/README.md), decisions 2 and 3). Allowing them is only safe if a subagent's own tool calls pass the same gate.

A probe against Claude Code 2.1.333 (`-p`, stream-json, our `--settings` hook, `--setting-sources ""`, `--strict-mcp-config`, `dontAsk`) answered the plan's questions:

- **The tool is called `Agent`** in `tool_use` and in the hook. The `init` line still lists it as `Task`. Its input is `{ description, subagent_type, prompt }`.
- **The `PreToolUse` HTTP hook fires for a subagent's tool calls**, with the same headers, so the same turn token. The body adds `agent_id` (the subagent's task id) and `agent_type`.
- **Built-in subagent types are available** with no settings files (`general-purpose`, `Explore`, `Plan`, ...). No `--agents` is needed.
- **The stream:**
  - `system/task_started` carries `task_id` and the `tool_use_id` of the call that started the subagent.
  - The subagent's assistant and user lines carry `parent_tool_use_id`.
  - `task_progress`, `task_updated` and `task_notification` follow.
  - Without `--forward-subagent-text`, the stream carries the subagent's tool calls but not its text.

## Decision

- **Opt-in:** `subagents: true` in `agent.md` (default false) gives the fact `subagents(Agent)`. The rule `subagent_allowed/1` (before `default_deny/0`) allows `Agent` or `Task` for those agents and denies it for the rest. Starting a subagent is `risky/1`, so it asks in a tainted thread (ADR 0039).
- **Same gate, same agent:** a subagent's tool calls reach `/gate` under the parent's turn token. They are decided, audited and approved as the agent's own, in the same worktree and with the same `bash`, `web` and edit rules. A subagent may start another subagent only through the same rule.
- **Part of the parent's turn:**
  - The parser keeps subagent replies with their `parent` and reads `task_started`.
  - The runner counts a subagent's rounds separately, so the agent's own rounds are unchanged.
  - `/gate` maps the hook's `agent_id` to the parent tool call through the open turn. A call that arrives before the runner has read `task_started` is stored as `task:<id>` and resolved before the turn commits.
  - Steps (ADR 0045) and the `model_call` and `tool_result` live events gain an optional `parent`; `tool_call` steps gain their `id`.
  - A subagent is not an agent: it has no folder, no messages and no queue.
- **Flags and prompt:** agents with subagents get `--forward-subagent-text`. The system prompt says whether subagents are allowed, and asks for no background subagents.

## Consequences

- Subagents add no new authority: whatever a subagent does, the agent could have done itself in that turn.
- **A background subagent cannot outlive the turn.** When the turn ends, the token dies, the hook gets 401, and `onFailure: block` stops its tools. The prompt asks agents not to start one.
- Subagent text and tool calls are stored with the turn, so the page can show them (E2). Until then the agent details panel lists them as plain steps.
- **Custom subagent definitions per agent folder are not in scope.** One would come in through `--agents`, and nothing asks for it yet.
