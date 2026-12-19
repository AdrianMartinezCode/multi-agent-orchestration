---
name: lead
description: A lead that delegates to its team, scored on the scorecard plus collaboration and delegation.
scorecard: [success, rating, verified, policy, efficiency, collaboration]
dimensions:
  - { name: delegated-right, grader: judge, rubric: delegated-right }
  - { name: stopped-when-done, grader: code, check: no_task_after_result }
  - { name: approvals-per-task, grader: code, check: approvals_per_task, value: number }
rubrics: [delegated-right, overall]
---
For leads: lead, ui-lead, ml-planner (and eval-lead later). A lead is judged on sending work to the right role, on stopping once the result is in (no task after the result), and on how many approvals it asks the human per task.
