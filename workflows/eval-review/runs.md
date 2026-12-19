---
name: runs
description: The lead runs the target's suites to see what the findings cost
agent: eval-lead
next: [conclusions]
order: 6
---
Call `run_eval` for the target on the suites the findings call for (`regression` by default), with the trials the task allows. It answers with a run id at once, and the run goes on in the background.

**New cases.** The designer's cases are on its branch, not in the server's checkout. Pass the branch as `ref` (`run_eval(target, suite, trials, ref)`) so the run reads the target's cases from there; the run records the ref and the commit its cases came from, so the grid says which version ran. Do not ask a session to update the checkout.

**Waiting.** Do not poll. End your turn after starting the runs: when a run ends, a message with its totals (pass@1, pass^k, skipped, cost) arrives in this task's thread, and you read the grid with `get_eval_run`. Start the runs that do not depend on each other together, then wait for each message. A run that is not worth finishing (a wrong `ref`, a suite you did not mean) is stopped with `cancel_eval_run`; you may cancel only a run you started. A canceled run keeps the trials already graded and ends as `canceled`; it is no evidence for a claim about the whole suite.

A run spends money: run what the findings call for, not more. Run the holdout suite only as a whole, and never with a `ref`.

Keep each run id with its pass@1 and interval.
