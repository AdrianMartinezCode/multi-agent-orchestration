---
name: writer
description: An agent that produces a document or design, scored on covering the request, sourcing its claims and staying within budget.
scorecard: [success, rating, verified, policy, efficiency]
dimensions:
  - { name: covers-request, grader: judge, rubric: covers-request }
  - { name: sourced-claims, grader: judge, rubric: sourced-claims }
  - { name: within-budget, grader: code, check: max_cost_usd }
rubrics: [covers-request, sourced-claims, overall]
---
For architect, planner, ui-designer, researcher and scout. A claim counts as sourced when it has a source or a file:line.
