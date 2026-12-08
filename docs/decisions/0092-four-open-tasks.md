# 0092. Four open tasks per caller

- Status: accepted
- Date: 2026-12-08
- Changes: [0067](0067-delegation-guards.md) (3 open tasks per caller)

## Context

An outside session (`external:desktop`) ran two efforts at once, a `lead` task and an `ml-planner` task. When one stalled on an approval, it tried to hand the problem to `ops` ([0090](0090-task-trees-and-ops-agent.md)), and the gate refused with `open_tasks/1`. It counted 2 open tasks, but it had 3: another Claude session used the same caller name and had an `ops` task open. A caller at the limit cannot reach the agent meant to unstick it.

## Decision

`max_open_tasks` in `rules/limits.pl` goes from 3 to 4, for every caller: agents, the human and outside sessions. Depth (3), cycles and budgets stay as in [0067](0067-delegation-guards.md).

## Consequences

- A session can run two or three efforts and still hand one problem to `ops`.
- An agent may fan out to four subtasks at once instead of three, so a run can spend faster; per-task budgets and `max_concurrent_tasks` still bound it.
- Sessions that share an `external:<name>` share the limit. Give each session its own name (`pnpm cli external add <name>`) to keep them apart.
