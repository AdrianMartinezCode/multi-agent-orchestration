Write new or changed cases for the kept findings of the targets. Load `case-writing`. Put them under `agentbus/agents/<id>/evals/<suite>/` or `agentbus/teams/<id>/evals/<suite>/`, in `regression` or `capability`, with the finding's task id as `source:`. Never write a held-out case: a case written here is tuned on. Commit on your own branch, for all targets together; never push or merge.

Return `branch` (the branch and the commit) and `files` (each file, with the finding it answers). When no finding can be graded by a check, say so in `files` and leave `branch` as `none`.
