---
name: cases
description: The designer writes new or changed cases for the kept findings, on its own branch
agent: eval-designer
next: [runs]
order: 5
---
Task `eval-designer` with the kept finding ids and the target. It loads `case-writing` and writes cases under `agents/<id>/evals/<suite>/` or `teams/<id>/evals/<suite>/`, in `regression` or `capability`, with the finding's task id as `source:`. It commits on its own branch; it never pushes or merges.

Never ask for a held-out case: a case written here is tuned on. The result names the branch and each file; keep both for `propose`.
