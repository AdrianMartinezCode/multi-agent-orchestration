---
name: confirm
description: After an approved change lands, re-run regression and holdout and mark the proposal confirmed or refuted
agent: eval-lead
next: []
order: 9
---
When the owning lead reports that its change landed, `run_eval` the target again on `regression` and on `holdout` (no `ref`: the change is in the checkout now), end your turn, and read each run with `get_eval_run` when its end message arrives. Do not poll. Call `conclude_run` with `proposal_id` and `outcome`: `confirmed` only when the run beats the proposal's `before_run` by more than its interval, `refuted` when it does not. A run that did not finish is neither: report it.

Report each proposal with its outcome and the runs that decided it. Then end the review.
