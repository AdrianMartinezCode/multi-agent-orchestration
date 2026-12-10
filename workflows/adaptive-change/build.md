---
name: build
description: The builder writes tests first, then the change, on its own branch
when: the task changes code, not only asks a question or wants an audit
agent: builder
cost: high
writes: true
---
Task `builder` with the approved spec, or the request itself when the plan has no spec. Its result names the branch and the check output; keep both for the checks.
