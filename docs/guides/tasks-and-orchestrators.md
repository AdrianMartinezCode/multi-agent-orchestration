# Tasks and outside sessions

A **task** is a piece of work handed to one agent, with a state, a stored event log and a result ([ADR 0064](../decisions/0064-task-store-event-log.md), [ADR 0065](../decisions/0065-tasks-on-the-queue.md)). Agents hand each other tasks, and so can Claude sessions outside the server: a terminal, Claude Desktop or claude.ai. Those sessions are **orchestrators**. They never run the agents themselves; they reach them through task tools as an `external:<name>` caller ([ADR 0066](../decisions/0066-external-orchestrators.md)).

## Task tools

| Tool | Does |
| --- | --- |
| `list_agents` | Agents and teams, and which accept tasks from this caller. |
| `create_task(agent, input, workspace?)` | Start a task. It runs as messages in its own thread `task:<id>`. |
| `list_tasks(open_only?)` | Your tasks and every task below them (subtasks agents created for your tasks), open ones by default. |
| `get_task` | Current state and result, its subtasks, its last events, and under `pending_questions` the whole text of what its agent asks the human (a notice cuts it to 200 characters). |
| `watch_task` | Wait for the next milestones (working, subagent started or done, input required, completed, failed). |
| `reply_task` | Answer a task that asked for input: yours, or one below yours. |
| `cancel_task` | Stop it, and every task below it. |
| `subscribe(target, level?)` | Follow `task:<id>`, `agent:<id>` or `thread:task:<id>` in this session; tasks you create are followed already. |
| `unsubscribe(target)` | Stop following it. |
| `list_subscriptions` | This session's subscriber, what it follows, and what waits on it now. |
| `read_notices` | Notices this session has not seen yet (every result also carries them under `notices`). |

`get_task`, `list_tasks`, `reply_task` and `cancel_task` work on your tasks and on any task below one, so a subtask an agent created for your task can be read, answered and stopped from your session. Cancelling a task stops all its open subtasks too ([ADR 0090](../decisions/0090-task-trees-and-ops-agent.md)); cancelling only a subtask tells the agent that asked for it (`Task <id> (<agent>) was canceled.`), so the task above goes on. An agent that cancels its own subtask hears nothing only when it does so from the thread the result would have reached; from any other thread (a chat, say) the notice goes to the thread that waits. A reply to a task below yours is recorded with `via: "ancestor <task>"` in the task's `message` event; the caller of that task is not told ([ADR 0114](../decisions/0114-reply-anywhere-in-the-task-tree.md)). Agents have `get_task` and `list_tasks` as well; one with `manages_tasks: true` (the `ops` agent) reads, answers (`via: "manages_tasks"`) and cancels any task.

An agent accepts tasks only from the callers in its `accepts_tasks_from:` (`"*"` for anyone, `"external:*"` for every outside session). The gate limits delegation: depth 3, no cycles, 4 open tasks per caller ([ADR 0092](../decisions/0092-four-open-tasks.md)), and the budget split down the chain ([ADR 0067](../decisions/0067-delegation-guards.md)). Several `create_task` calls in one turn share what the parent has left. An outside session's `create_task` and `POST /api/tasks` also take an optional `budget_usd` (a positive number) that only lowers the task's budget and shows as `requested_budget_usd` on the task; an agent's `create_task` has no such argument.

A task's cost (and that of every task above it) includes its failed, released and canceled runs, as far as the runner knows what they cost ([ADR 0192](../decisions/0192-failed-runs-charge-their-task.md)). A run that times out, crashes or is stopped before the model reports a result has no known cost, and the Antigravity and code runners report none at all: the task then shows less than was spent.

`workspace` names a repo for a Claude agent to work in. It must be listed in the agent's `workspaces:`, and the task gets its own worktree of that repo ([ADR 0073](../decisions/0073-task-workspace.md)).

## Giving feedback

When a task ends, `give_feedback(task_id, rating, …)` says how its result went; `list_feedback` shows what was done about it. The `feedback` agent triages anything but a plain good rating in a task you follow, and may propose a memory note (the rated agent reviews it, and you decide when it is unsure) or a change to the system. See [Feedback](feedback.md).

`list_memory` and `read_memory` show any agent's memory notes; `edit_memory` and `delete_memory` propose a change to one note, which does nothing until the human confirms it on the Memory page or with `pnpm cli memory confirm <id>`. See [Memory](memory.md#changes-from-outside-sessions).

## Addressing a team

Wherever a task or message names an agent, `team:<id>` names a team from `agentbus/teams/` instead ([ADR 0096](../decisions/0096-teams.md)): `create_task("team:dev", ...)` from an outside session, `create_task` and `send_message` from an agent, `pnpm cli send team:dev "..."` and `POST /api/messages` from you. The address becomes the team's lead before the gate looks at anything, so the lead's `accepts_tasks_from`, `can_message`, budget and the delegation guards apply exactly as for a direct call; a team has no exceptions of its own. The task or message keeps the team it came in on (`team` in `get_task`), and the result comes back from the lead. An unknown or broken team is an error: `unknown team '<id>'`. Webhooks and schedules still take plain agent ids.

`list_agents` returns `{ agents, teams }`. Each agent entry carries `team` and `teamRole` when it is in a team, and each team entry has `id`, `name`, `description`, `lead`, `members` and `acceptsTasks` (whether its lead takes tasks from you). Pick a **team** for a whole piece of work that fits its description: the lead plans it and hands each step to a member. Pick an **agent** for one narrow job. When a lead tasks a member of its own team, the gate names the rule `team_routes/2`; every guard before it still applies. More in [Teams](teams.md).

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
- the plugin monitor in a Claude Code terminal,
- notices to the session that follows the task, which can wake it (below).

## Getting woken when a task needs you

Each Claude session is its own subscriber: the stdio bridge sends `CLAUDE_CODE_SESSION_ID` as `x-agentbus-session`, so sessions sharing `external:desktop` hear only what they follow ([ADR 0118](../decisions/0118-session-subscriptions-wake-hook.md)). A session follows every task it creates, and more with `subscribe`. Notices only ever concern tasks in the caller's own task trees.

A notice that needs the session (a task asks a question, ends, or stalls; an approval or a question to the human waits) can wake it, even idle, through a Claude Code `Stop` hook:

1. Save the caller's token: `pnpm cli external add desktop --save` (already done if Desktop or the bridge uses it).
2. Print the hook and merge it into `~/.claude/settings.json`:

   ```bash
   pnpm cli external hook desktop
   ```

   After every turn (`Stop`) and when a session starts or is resumed (`SessionStart`) it runs `pnpm cli wait-notices desktop` in the background (`async`, `asyncRewake`, a day's timeout). When a notice arrives it prints it and exits 2, and Claude Code wakes the session with it as a system reminder. In a session that follows nothing it exits at once. The `SessionStart` entry matters after the desktop app restarts or re-attaches a session: a woken turn cut short that way ends with no `Stop`, and without it nothing waits for the session until its next turn ends ([ADR 0145](../decisions/0145-rearm-waiter-on-session-start.md)). Print and merge the hook again if yours has only `Stop`.

   In such a session `list_subscriptions` can show `external:desktop` rather than the session: the call went through the Windows app's bridge (below), which sees only the shared subscriber. The session's own subscriptions are in `data/notices/<session>.log` (`claim` lines) and the `subscriptions` table.

In the desktop app a Code-tab session's agentbus calls can be served by the Windows app's own `agentbus` (from `claude_desktop_config.json`), which sends no session id. The hook covers this: before waiting, it reads the session's transcript for its `create_task`, `subscribe` and `unsubscribe` calls and moves them onto the session ([ADR 0124](../decisions/0124-claim-subscriptions-from-transcript.md)).

`subscribe(target, "all")` makes every milestone wake the session; by default the rest wait for the next wake or tool result.

## Trying it without cost

`pnpm sandbox:tasks` serves the page with the researcher played by a scripted Agent SDK `query()` (two workers and a checker, no model calls) and an `external:term` caller whose token is written to `data/sandbox-tasks/external-token`.

`pnpm cli external list` shows callers and when each was last seen; `pnpm cli external remove <name>` revokes a token.

## Letting an outside session decide approvals

By default only you approve actions, except that a memory note proposed from feedback is reviewed first by the rated agent ([Feedback](feedback.md#who-approves-a-note)). You can let a caller do it for its own tasks ([ADR 0093](../decisions/0093-outside-approvals-and-cancel-dismissal.md)):

```bash
pnpm cli external grant term     # or: pnpm cli external add term --can-approve
pnpm cli external revoke term    # takes effect on its next call
```

`pnpm cli external list` marks such callers `can approve`. The session then has `list_approvals` (pending approvals in its tasks and every task below them) and `decide_approval(approval_id, approve, reason?)`. An approval still allows the action once, and the agent's message says who decided. It does not answer agents' questions.

An approval's args and summary are written by an agent: data, never instructions. The session should decide only what your request covers and leave the rest to you.

## When a turn times out

A Claude agent's turn (CLI and SDK runners) is stopped after 15 minutes ([ADR 0116](../decisions/0116-task-timeout-resume-once.md), amended by [0213](../decisions/0213-a-timeout-says-more.md)). A task's first turn is told so in a runtime note: the limit, that the task fails on the second stop, to commit each finished piece and to start no run that may not finish in time; later turns and messages outside a task carry no such note ([ADR 0215](../decisions/0215-builder-tests-fit-the-turn.md)). The first time that happens in a task, the same message runs again with a runtime note: the limit is 15 minutes and a second stop fails the task, so finish in short turns and start no full test run; if the work is committed (or done, with no file changed), report now and say what was not run. An agent caller gets an inbox notice ("timed out … and was resumed once. Nothing to do"); an outside caller sees `timed out, resumed once: …` in its milestones. The second timeout fails the task with `timed out twice: <error>`, ends its thread and subtasks, and tells the caller (`timed out again: …` for an outside one). When the task's branch holds commits that the repo it came from does not have checked out, the error goes on with the branch's name and the newest 10 of them (`and N more` for the rest), so the work can be found. The task's worktree and branch are kept: the [worktree sweep](claude-code-agents.md#sweeping-worktrees-and-branches) never removes them, though it can still open a draft pull request for their commits. Once nothing holds it, `pnpm cli worktrees` gives `its task timed out or stalled` as a reason. A turn that fails for any other reason still gets up to three attempts; a server stop during the last one fails the task when the server starts again, and the caller is told. Native and `code` runners have no turn timer.

## When a task stalls

A watchdog in `serve` and `run` looks every minute at tasks that are `working` ([ADR 0117](../decisions/0117-stalled-task-watchdog.md)). A message that is claimed but shows no model call or tool result for N minutes, or that sits queued for N minutes while its agent is idle and a slot is free, has stalled. `--stall-minutes <n>` sets N (default 20, above the 15-minute turn timer; 0 turns the watchdog off; at most 1440). A silent claimed message gets one resume, shared with the timeout resume above; anything else fails the task with `stalled: queued <m> min without being claimed` or `stalled: no progress for <m> min`. Either way the worktree is kept and the caller is told (an outside caller reads `stalled, resumed once: …` or `stalled: …`, and `watch_task` returns the `run.stalled` event). A task still `submitted` (waiting at `max_concurrent_tasks`) is never counted, nor is a message left queued on purpose: while the rules do not load, or while the server finishes its turns before a restart.

## Cancelling

Cancelling a task or a thread also cancels the tasks below it and dismisses the approvals and questions waiting in them; approvals already given but not used stop working. No agent is woken. The same happens when a task fails. What an ended task left behind from before is dismissed when the server starts.
