---
name: evaluator
description: An agent of the evals team, scored on proposals confirmed by a re-run, agreement of the judge with the human, findings that became cases and weekly eval spend.
scorecard: [success, policy, efficiency]
dimensions:
  - { name: proposals-confirmed, grader: code, check: proposals_confirmed }
  - { name: judge-agreement, grader: human, check: judge_agreement }
  - { name: findings-to-cases, grader: code, check: findings_to_cases }
  - { name: eval-spend-week, grader: code, check: eval_spend_week, value: number }
rubrics: []
---
For eval-lead and eval-designer (and eval-auditor, scored as a checker). The four dimensions are the team's self-measures (`get_self_measures`, ADR 0162 §7): the share of proposals a re-run confirmed, how far the judge agrees with the human's labels, how many findings became cases, and what the evals cost each week.
