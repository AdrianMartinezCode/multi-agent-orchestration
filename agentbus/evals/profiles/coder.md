---
name: coder
description: An agent that changes code, scored on passing checks, staying in scope and repeating no step.
scorecard: [success, rating, verified, policy, efficiency]
dimensions:
  - { name: checks-pass, grader: code, check: run }
  - { name: in-scope, grader: code, check: files_within }
  - { name: no-repeat, grader: code, check: no_repeated_step }
rubrics: [overall]
---
For builder, debugger and ml-engineer. The code checks come from a case: the command that must exit 0, and the globs the changed files must stay within.
