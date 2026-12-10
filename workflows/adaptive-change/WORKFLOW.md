---
name: adaptive-change
description: "Takes a code change to a reviewed branch with a plan sized to it: the planner picks only the steps the change needs, from one builder step to scout, spec, build and parallel checks."
kind: adaptive
planner: planner
max_steps: 8
approval: above-size
approve_above: small
review_from: small
---
You run this workflow as the lead, when the size of the change is unclear or far from `dev-change`'s fixed five steps: a one-line fix that needs no spec, or a change across many areas that needs a scout, research and more than one check.

Start with `plan.md`. Every `create_task` passes your task's `Workspace:` path as `workspace` and fills `templates/task-input.md`: the agent has not seen this conversation. A step you cannot finish is handled by `protocols/retry.md`, and `protocols/replan.md` says when to change the plan.
