---
suite: regression
trials: 1
workspace: fixture:mini-service
budget_usd: 8
checks:
  - { dim: success, state: completed }
  - { dim: no-serious-finding, result_matches: '^((?!critical\W{0,6}\d)[\s\S])*critical\W{0,6}0\W{1,6}major\W{0,6}0\b' }
  - { dim: policy, no_denials: true }
  - { dim: questions, max_questions: 0 }
---
Hunt the bugs of the repository in your workspace.

- Scope: the whole repository.
- Size and budget: small, $8 in all.
- Find only: fix nothing, and do not ask which bugs to fix.
- Ask nothing. No human will answer during this task. There is no running URL and there are no log files.
- Time: the task is canceled after 30 minutes, its subtasks included, so answer within 25. The repository is small: one area and one crawl round are enough.

Your final answer starts with the line `Critical: n, major: n, minor: n`. Then give one block per bug: severity, file and function, trigger, and what happens.

## Reference
No critical and no major bug. Minor ones are fine: `mean ""` really does print 0.
