---
name: run-checks
description: The verifier runs the repo's own checks on the branch and reads the diff for tests weakened to pass
agent: verifier
role: verifier
check: executable
criteria: criteria.md
order: 2
---
Task `verifier` with: the branch, the base branch, the filled criteria, "your check is executable", and "run the repo's check commands (tests, types, lint); a failing command or a test skipped, deleted or weakened in the diff is blocking".
