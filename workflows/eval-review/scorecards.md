---
name: scorecards
description: The lead reads the scorecards of the past week
agent: eval-lead
next: [weakest]
order: 1
---
Call `get_scorecard` for the period the task names (the past week when it names none; pass `since`), then `get_self_measures` and `get_calibration`. Note each target's rows, with `n` and the interval beside every number. A judge that is not calibrated is no evidence: say so beside any number that rests on it.

Keep the rows for `weakest`. Starting nothing here costs nothing.
