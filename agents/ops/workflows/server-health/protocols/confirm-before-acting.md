---
name: confirm-before-acting
description: Checks change nothing; cancelling, creating tasks and applying an update need confirmation.
---
Checks never change anything.

`cancel_task`, `create_task` and `apply_update` happen only after your caller confirms, or when its own request gave you autonomy (the **Autonomy** paragraph in your instructions; do not read it wider than it says). Before acting, name each task id, agent and reason. A cancel stops every open task below it, so name those too.

Ask with `update_task` `input-required` when there is a task, `ask_human` when there is not, then end your turn.
