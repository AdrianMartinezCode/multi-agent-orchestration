---
name: findings
description: The lead groups the findings by label and picks the ones that matter
agent: eval-lead
next: [cases]
order: 4
---
Call `list_findings` for the target and the period. Group the findings by label and count each group. Keep the groups that recur, or that cost the most in the scorecard, and drop a one-off with no pattern.

For each kept group name the finding ids that show it best. If you read a task yourself and see a failure the designer missed, `record_finding` it.
