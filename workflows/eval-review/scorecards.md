---
name: scorecards
description: The lead reads the scorecards of the past week
agent: eval-lead
next: [weakest]
order: 1
---
Call `get_scorecard` for the period the task names (the past week when it names none; pass `since`), then `get_self_measures` and `get_calibration`. Note each target's rows, with `n` and the interval beside every number. A judge that is not calibrated is no evidence: say so beside any number that rests on it.

Call `list_label_queue` too, and keep its counts by rubric and how many the task's rating contradicts: the review's question tells the human what waits for a label. It is read-only and never lists held-out items.

Keep the rows for `weakest`. Starting nothing here costs nothing.
