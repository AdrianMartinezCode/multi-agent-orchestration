---
name: make
description: The builder writes tests first, then the change, or fixes only the blocking findings it is given
agent: builder
role: maker
criteria: criteria.md
order: 1
---
Iteration 1: task `builder` with the request, the filled criteria and "tests first, commit on a new branch". Its result names the branch and the check output.

Later iterations: task `builder` with "Continue branch `<branch>`", the blocking findings of the iteration before, word for word, and "fix only these; do not weaken, skip or delete a test to make it pass".
