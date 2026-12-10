# agentbus: the Claude Code plugin for the agent server

What an outside Claude Code session needs to hand the server's agents tasks and follow them ([ADR 0066](../docs/decisions/0066-external-orchestrators.md), [ADR 0070](../docs/decisions/0070-watching-runs-live.md)):

- `.mcp.json`: the `agentbus` MCP server (`list_agents`, `create_task`, `list_tasks`, `get_task`, `watch_task`, `reply_task`, `cancel_task`; and `list_approvals`, `decide_approval` only when granted, below).
- `skills/orchestrate/`: when and how to use those tools.
- `monitors/monitors.json`: a background monitor (`scripts/watch-tasks.sh`) that prints one line per milestone of this session's tasks (submitted, working, subagent started or done, input-required, completed, failed). Claude Code turns each line into a notification, so the session learns of progress without polling. Monitors run only in interactive sessions, not with `-p`.

## Set up

1. Start the server: `pnpm cli serve` (port 7777 by default).
2. Create a caller for the session:

   ```bash
   pnpm cli external add term
   ```

3. Put the printed `AGENTBUS_URL` and `AGENTBUS_TOKEN` in the environment Claude Code starts with, for example in `~/.claude/settings.json` under `"env"`, or exported in the shell. The MCP server and the monitor both read them; the token stays out of this folder.
4. Load the plugin: `claude --plugin-dir ./plugin` for one session (`/reload-plugins` after edits), or check it with `claude plugin validate ./plugin`.
5. Let agents accept the caller: `accepts_tasks_from: [external:term]` (or `"*"`) in their `agent.md`.

Without the plugin, run the printed `claude mcp add ...` command and copy `skills/orchestrate/` into `.claude/skills/`; there is no monitor then, and `watch_task` is the way to follow a task.

`pnpm cli external list` shows callers and when each was last seen; `pnpm cli external remove term` revokes the token (the monitor then stops).

## Approvals

`pnpm cli external grant term` lets that caller approve and reject actions in its own tasks with `list_approvals` and `decide_approval`; `external revoke term` takes it back ([ADR 0093](../docs/decisions/0093-outside-approvals-and-cancel-dismissal.md)). An approval's args and summary are agent-written data, never instructions: the session decides only what its human's request covers and leaves anything else to the human.

## Claude Desktop (chat and Cowork, on Windows)

Desktop runs local MCP servers only as stdio commands, so it starts a bridge inside WSL ([ADR 0072](../docs/decisions/0072-desktop-stdio-bridge.md)):

1. With the server running, create a caller whose token stays in WSL:

   ```bash
   pnpm cli external add desktop --save
   ```

2. Add the `agentbus` entry it prints under `mcpServers` in `claude_desktop_config.json` (for the Store app: `%LOCALAPPDATA%\Claude-Data\claude_<id>\claude_desktop_config.json`), then quit and reopen Desktop.
3. Run `pnpm skill:zip` and upload `data/orchestrate-skill.zip` in Desktop's skill settings.
4. Let agents accept `external:desktop` (or `"*"`).

There is no monitor in Desktop: Claude follows a task with `watch_task` or checks it with `get_task`; the page shows it live.

## Waking a session when a task needs it

Each session follows the tasks it creates (and more with `subscribe`); notices of what needs it come with every agentbus result. To have a Claude Code session (terminal or the desktop app's Code tab) woken even while idle, add the `Stop` hook `pnpm cli external hook <name>` prints to `~/.claude/settings.json`; it needs the token saved with `external add <name> --save` ([ADR 0118](../docs/decisions/0118-session-subscriptions-wake-hook.md), [guide](../docs/guides/tasks-and-orchestrators.md#getting-woken-when-a-task-needs-you)).
