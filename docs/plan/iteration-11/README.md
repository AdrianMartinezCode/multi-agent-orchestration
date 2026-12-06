# Iteration 11 plan: agent core — tasks, outside orchestrators, Agent SDK runner

Status: built and checked with a real research run (2026-12-06). Direction in [ADR 0063](../../decisions/0063-standalone-agents-and-external-orchestrators.md); design and research in [docs/research/agents-core](../../research/agents-core/README.md).

Test: **a terminal Claude session calls `create_task("researcher", ...)`, follows it with `watch_task`, the page shows the run with two worker rows, and `get_task` returns the report.**

## Requirements (from the human, 2026-12-06)

1. The researcher is a standalone agent run by the server, with its own subagents (`research-worker`, `citation-checker`); never a subagent of the calling session.
2. Claude-backed agents run through the Agent SDK (`query()`) instead of `claude -p --resume`.
3. Outside Claude sessions (terminal, desktop, claude.ai) are orchestrators: they reach agents only through agentbus task tools, as `external:<session>` callers.
4. Runs are watchable live: the page over SSE, outside sessions with `watch_task`, Claude Code terminals with a plugin monitor, all from one stored event log with a per-task `seq`.
5. The researcher accepts tasks from other agents, under gate guards: depth 3, no cycles, 3 open tasks per caller, budget split down the chain ($3 cap per research task), 2 concurrent researcher runs.

## What we found

- The queue, gate, turn commit and steps already carry most of what a task needs. A task can ride on the queue: creating one enqueues a `kind: "task"` message in the task's own thread, so claiming, retries, cancel, hop and turn limits, instances and the page keep working.
- `kind: "task"` already exists on `Envelope` (ADR 0003) and is unused.
- Live events are in-process and lost on restart (ADR 0017); watchers outside the process need a stored log they can resume from. Only task events need storing; the page's other live events stay as they are.
- agentbus today serves only Claude turns the server started, keyed by a per-turn token (ADR 0021, 0023). Outside sessions need a lasting token and an identity of their own.
- The hop and thread-turn limits are Prolog over thread facts (`rules/limits.pl`, ADR 0035). Delegation guards fit the same shape over task facts.
- Subagent steps are already stored with a `parent` and drawn on the page (ADR 0048, 0052); the SDK's `parent_tool_use_id` maps onto that.

## Epics

| # | Epic | Owns | Depends on | ADR |
| --- | --- | --- | --- | --- |
| E0 | Task store and event log | `tasks` and `task_events` tables (schema v10), `TaskStore` (create, state machine on A2A states, per-task `seq`, events after a cursor, open count per caller, ancestor chain), database tab lists both | none | 0064 |
| E1 | Task lifecycle on the queue | `create_task` enqueues a `kind: "task"` message in thread `task:<id>`; turn start, tool calls, subagents and turn end append task events; a turn ending with nothing queued in the thread completes the task with its output; `update_task` for an agent to set `input-required` or finish with a result; results and questions reach the caller's inbox as messages; `reply_task`, `cancel_task` (reuses thread cancel); `accepts_tasks_from:` and its gate rule | E0 | 0065 |
| E2 | agentbus task tools and outside callers | `list_agents`, `create_task`, `get_task`, `watch_task` (long-poll, milestones only, max 30 s), `reply_task`, `cancel_task` for agents and outside sessions; `external:<name>` identities with a lasting token (`pnpm cli external add <name>`), a `/mcp/external` endpoint, an `orchestrate` skill for terminals | E1 | 0066 |
| E3 | Delegation guards | Prolog rules over task facts: depth ≤ 3, no cycles, ≤ 3 open tasks per caller, budget inherited and split with a per-agent cap, concurrent runs per agent (others wait as `submitted`) | E2 | 0067 |
| E4 | Agent SDK runner | `@anthropic-ai/claude-agent-sdk` pinned; `runner: sdk` beside the CLI runner until parity; gate as an in-process `PreToolUse` callback; agentbus as an in-process MCP server; `maxBudgetUsd`; session resume per thread; subagent stream (`parent_tool_use_id`) → steps and task events; metrics from SDK results | E0 | 0068 (supersedes 0008, 0027 when the CLI runner is removed) |
| E5 | Agent-owned subagents and the researcher | `agents/<name>/subagents/*.md` loaded with the agent and passed as the SDK's `agents`; the web researcher with `research-worker` and `citation-checker`, workspace `runs/<task_id>/` | E4 | 0069 |
| E6 | Watching runs live | `GET /api/tasks`, `GET /api/tasks/:id`, `GET /api/tasks/:id/stream` (SSE with `Last-Event-ID` = `seq`); the page's task view (task → run → subagent rows, lineage tree); a plugin monitor that streams milestones into a Claude Code terminal | E1, E4 | 0070 |
| E7 | Verify | unit and integration tests; the acceptance test with a fake SDK; `pnpm sandbox:tasks`; browser e2e; one real research run | all | — |

```
E0 ── E1 ── E2 ── E3
 │      └──────────────┐
 └── E4 ── E5 ──────── E6 ── E7
```

E0 to E3 need no new dependency and no model calls; E4 is the risky one (a new SDK) and starts once E0 lands.

## Decided by the human (2026-12-06)

1. **Agent file format: keep ours** (ADR 0011). `agent.md` gains `subagents: [names]` and `accepts_tasks_from:`; the files in `agents/<name>/subagents/` use Claude Code's subagent format, since only the SDK reads them.
2. **The researcher: transform `agents/researcher`** into the web researcher (lead + `research-worker` + `citation-checker`). Reading code stays with `planner` and `coder`.

## Iteration checklist

1. [x] `pnpm check` passes.
2. [x] Unit: task state machine (allowed and refused transitions), per-task `seq` and cursor reads, ancestor chain, open count; milestone filter; guard rules (depth, cycle, open tasks, budget split, concurrency); SDK message → step and event mapping.
3. [x] Integration: an agent creates a task for another, the result reaches its inbox and wakes it; an `input-required` question round-trips through `reply_task`; `cancel_task` stops the run; an outside token creates and watches a task through `/mcp/external`.
4. [x] Acceptance (fake SDK): `create_task("researcher")` from an outside caller, `watch_task` sees two `subagent.started` and `subagent.done`, `get_task` returns `runs/<id>/report.md`.
5. [x] E2E: `pnpm sandbox:tasks` in a headless browser shows the task, its run and two worker rows live.
6. [x] The human runs one real research task from a Claude Code terminal and watches it on the page (2026-12-06, `t_38f2cbd4`, $0.65; fixes in [ADR 0071](../../decisions/0071-first-real-research-run-fixes.md)).

## As built

- E0 ([ADR 0064](../../decisions/0064-task-store-event-log.md)): `src/store/tasks.ts`, schema v10 with `tasks` (plus `reply_thread`, `cause`) and `task_events`; `test/tasks-store.test.ts`.
- E1 ([ADR 0065](../../decisions/0065-tasks-on-the-queue.md)): `src/tasks.ts` (task ops, settling after commit and failure, caller notices, the `tool.called` listener); the four tools in `src/tools.ts` and `src/act.ts`; `accepts_tasks/2` and `own_task/0` in `rules/gate.pl`; `accepts_tasks_from:` moved here from E2 because the gate needs it. `test/tasks-flow.test.ts` covers create → complete → caller woken, deny, input-required round trip, `cancel_task`, ownership errors, a run that gives up, the human cancelling, and stored tool calls.
- E2 ([ADR 0066](../../decisions/0066-external-orchestrators.md)): `src/store/externals.ts` (hashed tokens, schema v10), `pnpm cli external add|list|remove`, `src/task-service.ts` (create, reply, cancel, get, watch with milestones, wait for a final state; shared with the page later), `src/agentbus/external.ts` at `/mcp/external`, `description:` in frontmatter, `plugin/skills/orchestrate/SKILL.md` and `plugin/README.md`. An `input-required` question is stored in its `task.state` event so outside callers can read it. Agents do not get the read tools; they hear back in their inbox. `test/external.test.ts`.
- E3 ([ADR 0067](../../decisions/0067-delegation-guards.md)): `src/task-guards.ts` builds the facts (depth, chain agents and callers, open tasks counting this turn's creates, budget left) and a new task's budget; `rules/gate.pl` gains `task_depth/1`, `task_cycle/1`, `open_tasks/1`, `task_budget/1` (also for turns of an over-budget task), limits in `rules/limits.pl`; `max_budget_usd:` and `max_concurrent_tasks:` in frontmatter; cost rolls up the chain on commit; `claimNext` holds a task's first message at the agent's concurrency limit. Gate cases in `test/gate.cases.ts`, `test/task-guards.test.ts`.
- E4 ([ADR 0068](../../decisions/0068-agent-sdk-runner.md)): `@anthropic-ai/claude-agent-sdk` 0.3.337 pinned; `src/claude/sdk-runner.ts` (`ClaudeSdkRunner`, `sdkOptions`, `ClaudeRunnerSwitch`), `runner: cli | sdk` in frontmatter; `src/claude/turn-stream.ts` now holds the per-event logic for both runners and stores subagent task events; `decideToolUse` in `src/server/gate-route.ts` serves the HTTP hook and the SDK callback. Not sampled for SDK runs: memory and CPU. `test/sdk-runner.test.ts` drives it with a fake `query()`. Real run on 2026-12-06 (Claude Code 2.1.335, `model: haiku`, `runner: sdk`, scratch agents folder): turn 1 ran `ls` (allowed by `bash_allowed/2` through the in-process hook) and answered with the file names; turn 2 in the same thread resumed the same session, had `cat a.txt` denied by `bash_allowed/2`, and called agentbus `remember` over HTTP MCP, which wrote memory. Steps, audit rows, session and metrics were stored as with the CLI runner; both turns together cost under one cent.
- E5 ([ADR 0069](../../decisions/0069-agent-owned-subagents-researcher.md)): `subagents: [names]` with `src/subagent-files.ts` reading `subagents/<name>.md` in Claude Code's format; named subagents need `runner: sdk` and reach the SDK as `agents`; the `Agent` tool's action carries `subagent(Type)` and `subagent_allowed/1` allows only named types. `agents/researcher` is now the web researcher (Opus lead, Sonnet `research-worker`, Haiku `citation-checker`, `runs/<task id>/` in its worktree, accepts tasks from anyone, $3 cap, 2 at once); `coder` no longer messages it. `test/subagent-files.test.ts`, new gate cases.
- E6 ([ADR 0070](../../decisions/0070-watching-runs-live.md)): `src/server/tasks-route.ts` (task API, per-task SSE, `/external/stream`), `src/task-feed.ts` (milestone lines, store-wide cursor via `eventsSince`), the plugin manifest, `.mcp.json`, monitor and `scripts/watch-tasks.sh` in `plugin/`, the page's Tasks view (`web/src/tasks.ts`, `TasksView.tsx`, `TaskTree.tsx`), demo tasks in `scripts/seed-tasks.ts`. The browser check found that task threads could not name an instance worktree (`task:` holds a colon), so every researcher task failed; they now use `<agent>@task@<id>`. The monitor script was run against a live server and printed the expected lines; it has not yet run inside an interactive Claude Code session. `test/tasks-route.test.ts`, `web/test/tasks.test.ts`, a worktree case.
- E7: `scripts/fake-researcher.ts` plays the researcher as a scripted `query()` (asks the gate for two `research-worker`s and a `citation-checker`, streams them, writes `runs/<id>/report.md` in its worktree); `scripts/sandbox-tasks.ts` (`pnpm sandbox:tasks [port]`) serves the real `agents/researcher` with it and adds `external:term`. `test/acceptance-tasks.test.ts` is the acceptance test over real HTTP (create_task, watch_task until completed with two workers started and done, get_task with the report path and $0.42, three `tool:Agent` audit rows allowed by `subagent_allowed/1`); `test/e2e/tasks.e2e.ts` drives the Tasks view and sees a worker running live, then two workers and the checker completed. The plugin monitor script against `sandbox:tasks` printed every milestone of an external task. Not checked: the monitor inside an interactive Claude Code session, and a real research run (checklist item 6).

## Cross-cutting decisions made in this plan

- Tasks ride on the message queue (one thread per task) instead of a second scheduler, so retries, cancel, limits, instances and the page apply unchanged.
- Only task events are stored with a `seq`; the page's other live events stay in-process (ADR 0017 stands for them).
- The CLI runner stays until the SDK runner reaches parity on the existing Claude tests, then a later ADR removes it.

## Out of scope

- Channels (`notifications/claude/channel`) for two-way terminal push: research preview, needs a dev flag.
- MCP's native task support in place of `watch_task` polling.
- A2A over HTTP, Agent Cards, a gateway.
- Publishing the agents as a Claude Code plugin marketplace.
- An LLM-judge evaluation set for the researcher.
