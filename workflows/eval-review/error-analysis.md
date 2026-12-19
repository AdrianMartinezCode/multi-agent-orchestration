---
name: error-analysis
description: The designer reads about thirty recent tasks of the target and labels each failure
agent: eval-designer
next: [findings]
order: 3
---
Load `error-analysis-review`. Task `eval-designer` once per target from `weakest`, with the target and the ids of about 30 of its recent tasks, the failed ones first. The designer reads each task with `get_task_trace` (its input, result and steps, whoever created it), writes in its own words what went wrong, then labels it from the failure taxonomy (seeded from MAST) with `record_finding`: one finding per failure, labelled by its first wrong step.

Ask `eval-auditor` too when the judge's verdicts or the cases already there are in doubt. A task that went right gets no finding. The results are finding ids, not a summary of the tasks.
