---
name: team
description: Every team, scored on success, pass^k, handoffs and the total cost of a task.
scorecard: [success, rating, policy, efficiency, collaboration]
dimensions:
  - { name: pass-k, grader: code, check: pass_hat_k }
  - { name: handoffs, grader: code, check: handoffs, value: number }
  - { name: cost-per-task, grader: code, check: cost_per_task, value: number }
rubrics: [overall]
---
The profile of a team (ADR 0162 §3). Rework loops and human questions per task are part of the collaboration numbers on the scorecard.
