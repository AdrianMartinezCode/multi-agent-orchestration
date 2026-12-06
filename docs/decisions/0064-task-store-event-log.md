# 0064. Tasks and a stored task event log with a per-task `seq`

- Status: accepted
- Date: 2026-12-06

## Context

[ADR 0063](0063-standalone-agents-and-external-orchestrators.md) makes the task the unit an orchestrator hands over (the human, another agent or an outside Claude session), with A2A states, and asks for runs that outside watchers can follow and resume. Live events today are in-process and not stored ([0017](0017-live-events.md)), so a watcher that reconnects, or one in another process, misses what happened. The delegation guards (iteration 11, E3) also need each task's caller, parent and state as data.

## Decision

- **A `tasks` table** (schema v10): `id` (`t_` + 8 hex), `agent` (who does it), `requested_by` (an agent id, `human` or `external:<name>`), `parent_task_id` (the task whose run created it, for lineage and guards), `thread` (`task:<id>`, the thread its messages run in), `input`, `state`, `result`, `error`, `budget_usd`, `cost_usd`, `created_at`, `updated_at`.
- **States are A2A's**: `submitted → working → input-required → completed | failed | canceled`. Allowed moves: `submitted → working | failed | canceled`; `working → input-required | completed | failed | canceled`; `input-required → working | failed | canceled`. The three final states never change. A refused move throws, so a bug cannot reopen a finished task.
- **A `task_events` table**: `(task_id, seq)` primary key, `type`, `data_json`, `created_at`. `seq` counts from 1 per task and is assigned in the same transaction as the insert. Types: `task.state`, `run.started`, `tool.called`, `subagent.started`, `subagent.done`, `run.done`, `message`. Creating a task writes `task.state submitted` as `seq` 1, and every state change writes its own `task.state` event in the same transaction.
- **Readers resume by cursor**: `events(taskId, afterSeq, limit)` returns the events with a larger `seq`, in order. The page's SSE (`Last-Event-ID`), `watch_task` and the plugin monitor all read this one log (E2, E6).
- **`TaskStore`** on `Store` as `store.tasks`, like approvals and questions: `create`, `get`, `list`, `setState`, `addCost`, `append`, `events`, `openCount(requestedBy)`, `runningCount(agent)`, `chain(id)` (the task and its ancestors, nearest first).
- Both tables join the database tab's allow-list ([0046](0046-database-tab.md)).

## Consequences

- Task progress survives restarts and can be replayed from any `seq`, so watchers in other processes and reconnecting pages miss nothing.
- Only task events are stored; the page's other live events stay in-process. This supersedes [0017](0017-live-events.md) for task events only.
- The event log grows with every tool call of a task run. Pruning is deferred until it matters.
