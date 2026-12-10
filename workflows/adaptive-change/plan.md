---
name: plan
description: The planner sizes the change and stores the plan on your task; you get it approved when it is larger than small
agent: planner
order: 1
---
Task `planner` with `templates/task-input.md`, first line `Workflow: adaptive-change, step: plan`, and the request as given. Its result is the stored plan; read it again with `get_plan("adaptive-change")` whenever you need the current state.

If the plan's approval is `pending`, call `update_task` with state `input-required` (`ask_human` when you have no caller): the size, the rationale and the steps in at most 15 lines, then "Reply `approve`, or say what to change." Offer the options Approve and Change, and end your turn. Record the answer with `update_plan(approval: approved)` or `rejected`. On changes, task `planner` again with the plan and the changes; it stores a new version.

With approval `not-required` or `approved`, start the steps in `Now:`.
