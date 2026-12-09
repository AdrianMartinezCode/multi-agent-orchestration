# 0114. Answer questions anywhere in one's task tree

- Status: accepted
- Date: 2026-12-09
- Refines: [0065](0065-tasks-on-the-queue.md), [0090](0090-task-trees-and-ops-agent.md). Amends 0065's rule that only a task's caller replies. [0093](0093-outside-approvals-and-cancel-dismissal.md) is unchanged.

## Context

A caller could read and cancel any task below its own (ADR 0090) but could answer only the tasks it created. When a subtask an agent created for the caller's task asked a question, the question stayed with that agent, and an outside session that saw it in `get_task` could not answer it.

## Decision

- `reply_task` works on an `input-required` task the caller created or that sits below one it created. An agent with `manages_tasks: true` may reply to any task. The human may reply to any task (`human_any/0`).
- Same pattern as cancel and read in ADR 0090: TypeScript works out how the task relates to the caller (`own`, `below`, `other`) and the gate decides on it. The action term is `[reply_task, Rel]`. `reply_task(own)` and `reply_task(below)` are allowed by `own_task/0`; `reply_task(other)` is allowed or denied by `manages_tasks/1`, and is `risky`, so it asks in a tainted thread.
- `taskActionError` checks only that the task exists and is `input-required`; whose task it is is the gate's.
- **Attribution.** When the reply comes from someone other than the task's direct caller, the task's `message` event carries `via`: `ancestor <task id>` (the nearest task above it that the replier created) or `manages_tasks`. `from` stays the plain caller id. There is no schema change: `via` is a new optional key in the event's JSON data. The page does not render task `message` events, so nothing changes there.
- The task's direct caller is not told that someone above answered for it.
- Not changed: `list_approvals` and `decide_approval` (ADR 0093), `update_task`, `cancel_task`, `get_task`, `list_tasks`. A reply never decides an approval or answers an `ask_human` question.

## Consequences

- An outside session can unblock a subtask deep in its tree without the agent in between.
- A caller might answer a question that was meant for the agent above it. The `via` key makes that visible in `get_task` and the log.
- Outside callers never hold `manages_tasks`, so for them a task outside their tree is always denied.
