# 0063. Standalone agents with their own subagents; outside Claude sessions as orchestrators

- Status: proposed
- Date: 2026-12-06

## Context

We want to use dedicated agents, starting with a researcher, from a normal Claude session (terminal, desktop or claude.ai) while still watching them on the page. Running the researcher as a subagent of the calling Claude session would hide its work inside that session: the page could not show it, the gate could not see who asked, and other agents could not use it. The investigation and full design are in [research/agents-core](../research/agents-core/README.md).

## Decision

- **Agents run on our server.** The researcher is a standalone agent: `new Agent()` loads `agents/researcher/agent.md` and the server starts its run. It is never a subagent of the calling session.
- **Subagents belong to the agent.** The researcher's helpers (`research-worker`, `citation-checker`) are declared in `agents/researcher/subagents/` and run inside the researcher's run.
- **Claude-backed agents move to the Agent SDK** (`query()`), which reports subagent activity (`parent_tool_use_id`, `agent_id`), takes in-process `PreToolUse` callbacks for the gate, and enforces `maxBudgetUsd`. This will supersede [0008](0008-claude-code-headless.md) and [0027](0027-claude-invocation-flags.md) once built.
- **Outside Claude sessions are orchestrators.** They reach agents only through agentbus task tools (`list_agents`, `create_task`, `get_task`, `watch_task`, `reply_task`, `cancel_task`), as `external:<session>` callers the gate can identify.
- **Runs are watchable live.** One stored event log with a per-task `seq` feeds the page (SSE), outside sessions (`watch_task`, milestones only) and Claude Code terminals (a plugin background monitor). This will supersede part of [0017](0017-live-events.md).
- **The researcher accepts tasks from other agents** (`accepts_tasks_from: ["*"]`). Results and questions go to the caller's inbox. The gate enforces, as Prolog rules next to [0035](0035-thread-limits-turn-check.md)'s limits: delegation depth 3, no cycles, 3 open tasks per caller, a budget split down the chain with a $3 cap per research task, and 2 concurrent researcher runs.

Open: whether agent files move to Claude Code's subagent frontmatter with our fields under `orchestrator:`, or keep [0011](0011-agent-frontmatter-parsing.md)'s format and map it for the SDK.

## Consequences

- Work started from any Claude session shows on the page and passes the gate like any other caller.
- The Claude runner, the live-events store and agentbus all change; each concrete step needs its own ADR when built.
- Multi-agent research costs about 15× a chat in tokens; budgets and the straightforward path (no subagents for simple questions) are the guards.
- Agent SDK option names change often; pin the version and re-check on upgrade.
