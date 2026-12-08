# Tasks and outside sessions

A **task** is a piece of work handed to one agent, with a state, a stored event log and a result ([ADR 0064](../decisions/0064-task-store-event-log.md), [ADR 0065](../decisions/0065-tasks-on-the-queue.md)). Agents hand each other tasks, and so can Claude sessions outside the server: a terminal, Claude Desktop or claude.ai. Those sessions are **orchestrators**. They never run the agents themselves; they reach them through task tools as an `external:<name>` caller ([ADR 0066](../decisions/0066-external-orchestrators.md)).

## Task tools

| Tool | Does |
| --- | --- |
| `list_agents` | Agents this caller may hand tasks to. |
| `create_task(agent, input, workspace?)` | Start a task. It runs as messages in its own thread `task:<id>`. |
| `get_task` | Current state and result. |
| `watch_task` | Wait for the next milestones (working, subagent started or done, input required, completed, failed). |
| `reply_task` | Answer a task that asked for input. |
| `cancel_task` | Stop it. |

An agent accepts tasks only from the callers in its `accepts_tasks_from:` (`"*"` for anyone). The gate limits delegation: depth 3, no cycles, 3 open tasks per caller, and the budget split down the chain ([ADR 0067](../decisions/0067-delegation-guards.md)).

`workspace` names a repo for a Claude agent to work in. It must be listed in the agent's `workspaces:`, and the task gets its own worktree of that repo ([ADR 0073](../decisions/0073-task-workspace.md)).

## From a Claude Code terminal

1. Start the server: `pnpm cli serve`.
2. Create a caller: `pnpm cli external add term`. It prints `AGENTBUS_URL`, `AGENTBUS_TOKEN` and a `claude mcp add` command.
3. Load the `agentbus` plugin from [`plugin/`](../../plugin/README.md). It adds the task tools, an `orchestrate` skill, and a background monitor that streams each task's milestones into the session, so it learns of progress without polling.

Then ask the session something like "ask the researcher to compare SQLite WAL and rollback journal modes".

## From Claude Desktop

Desktop runs local MCP servers as stdio commands, so `pnpm cli mcp-stdio <name>` bridges to the server ([ADR 0072](../decisions/0072-desktop-stdio-bridge.md)). The steps are in [`plugin/README.md`](../../plugin/README.md#claude-desktop-chat-and-cowork-on-windows).

## Watching a run

Every task run can be followed live from one stored event log with a per-task `seq` ([ADR 0070](../decisions/0070-watching-runs-live.md)):

- the page's **Tasks** view (runs, subagents, subtasks, questions, result),
- `watch_task` from any outside session,
- the plugin monitor in a Claude Code terminal.

## Trying it without cost

`pnpm sandbox:tasks` serves the page with the researcher played by a scripted Agent SDK `query()` (two workers and a checker, no model calls) and an `external:term` caller whose token is written to `data/sandbox-tasks/external-token`.

`pnpm cli external list` shows callers and when each was last seen; `pnpm cli external remove <name>` revokes a token.
