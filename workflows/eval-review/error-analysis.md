---
name: error-analysis
description: The designer reads about thirty sampled tasks of the target and labels each failure
agent: eval-designer
next: [findings]
order: 3
---
Load `error-analysis-review`. Pick the tasks yourself: call `sample_tasks` with the target, the period of the review as `since` and `n` of about 30 (50 at most). It answers with task ids weighted to failure signals (failed, cancelled, timed out, stalled, retried, rated below good), a few completed tasks for contrast, and each task's signals. Do not ask the human or a session for ids, and do not ask for `manages_tasks`. Held-out trials are never in the sample.

Task `eval-designer` once per target from `weakest`, with the target and those ids. The designer reads each task with `get_task_trace` (its input, result and steps, whoever created it), writes in its own words what went wrong, then labels it from the failure taxonomy (seeded from MAST) with `record_finding`: one finding per failure, labelled by its first wrong step. A long trace comes back with its first steps, its last ones and every denied step; a `[cut]` step marks each gap and names the offset, so read a gap with `get_task_trace` and `offset` before you label a failure that may be inside it.

If `sample_tasks` signals mostly timeouts, say so in the findings: they dominate some agents' signals and may hide other failures (ADR 0168 watch).

Ask `eval-auditor` too when the judge's verdicts or the cases already there are in doubt. A task that went right gets no finding. The results are finding ids, not a summary of the tasks.
