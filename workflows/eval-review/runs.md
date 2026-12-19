---
name: runs
description: The lead runs the target's suites to see what the findings cost
agent: eval-lead
next: [conclusions]
order: 6
---
Call `run_eval` for the target on the suites the findings call for (`regression` by default), with the trials the task allows. It answers with a run id at once; read the run with `get_eval_run` when it ends. A run spends money: run what the findings call for, not more.

Keep each run id with its pass@1 and interval.
