# 0070. Runs are watched live from the task event log: page SSE, a text feed for a plugin monitor

- Status: accepted
- Date: 2026-12-06

## Context

[ADR 0063](0063-standalone-agents-and-external-orchestrators.md) wants every run watchable while it happens: on the page, from an outside session with `watch_task` ([0066](0066-external-orchestrators.md)), and in a Claude Code terminal without the session polling. Task events already carry a per-task `seq` ([0064](0064-task-store-event-log.md)) and runs record `run.started`, `run.done`, `subagent.started` and `subagent.done` ([0065](0065-tasks-on-the-queue.md), [0068](0068-agent-sdk-runner.md)). Claude Code plugins can declare monitors: a background command whose printed lines reach the session as notifications. A monitor's command cannot read the plugin's `userConfig`, and monitors do not start with `-p`.

## Decision

- **One source.** Every watcher reads `task_events`. Streams poll the store (500 ms) rather than an in-process bus, so events written by any process, and missed ones after a reconnect, arrive the same way.
- **Page API** (startup token, as the rest of `/api`): `GET /api/tasks`, `GET /api/tasks/:id` (task, events, children, the chain above it), `POST /api/tasks` (the human hands an agent a task through the task service; the gate's `human_any/0` lets the human task any agent), `POST /api/tasks/:id/reply` (only for the human's own tasks), `POST /api/tasks/:id/cancel` (cancels the task's thread, [0058](0058-cancel-thread.md)).
- **`GET /api/tasks/:id/stream`**: SSE, `event: task_event`, `id: <seq>`, from `Last-Event-ID` or `?after=`; it ends once the task is final and every event is sent.
- **`GET /external/stream`**: for an `external:<name>` token, plain text, one line per milestone of tasks that caller created (or that sit below one it created), from the moment of connecting: `[researcher · t_42] submitted: …`, `working`, `<subagent> started: …`, `<subagent> completed: …`, `input-required: "…" (answer with reply_task)`, `completed: <result> · $1.84`, `failed: …`. Tool calls and run boundaries are left out to keep a session's context small. A store-wide cursor (the `task_events` rowid) orders the feed.
- **The plugin** (`plugin/`, name `agentbus`): `.claude-plugin/plugin.json`, `.mcp.json` (the external task tools), the `orchestrate` skill, and `monitors/monitors.json` running `scripts/watch-tasks.sh`, which `curl -N`s the feed, reconnects every 10 s, and stops on a refused token. Both the MCP server and the monitor read `AGENTBUS_URL` and `AGENTBUS_TOKEN` from the environment Claude Code starts with, since a monitor cannot read `userConfig`; `pnpm cli external add` prints both. Without the token the monitor exits at once.
- **The page's Tasks view**: the task list (state, agent, caller, cost; refreshed every 3 s), a form to hand an agent a task, and the selected task with what was asked, its question with an answer box when it waits on the human, the live tree (each run in its thread, the subagents that run started, tasks it handed on), and the result. The tree follows the task's SSE stream.
- **Instance worktrees for task threads.** An instantiated agent's worktree is named from its thread ([0051](0051-worktree-per-instance.md)), and `task:<id>` holds a `:`. It is named `<agent>@task@<id>` instead, which reads back unambiguously since other thread ids never hold `@`. Found by the browser check: every task for the researcher failed before.

## Consequences

- An outside terminal learns of progress from notifications instead of spending turns on `watch_task`; `watch_task` stays for `-p` runs and other clients.
- The page and the monitor see the same milestones the store holds; nothing is lost on reconnect, at the cost of a 500 ms poll per open stream.
- The token sits in the user's environment rather than the plugin's secure config.
- Answering a demo task on the page queues a real turn for its agent; demo databases for the Tasks view should not be served with real Claude agents (E7 adds a fake-runner sandbox).
