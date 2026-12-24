---
name: verdict
description: The lead picks one of four verdicts from what it measured
agent: eval-lead
next: [act]
order: 4
---
Pick one verdict, from the evidence of `intake` and `measure`:

- `confirmed`: the behaviour is real and repeats, or one trace shows a rule broken with no doubt. Give a severity: `high` when it can lose work, spend money or touch what it should not; `medium` when it makes the result wrong but is caught later; `low` for a lapse with little cost.
- `not-reproduced`: you read the cited tasks and recent ones, and the run if you made one, and it does not show. Say what you read.
- `one-off`: it happened in the cited task and nothing else shows it.
- `not-an-agent-problem`: the cause is outside the agent (server, tool, environment, data). Say what you think it is and who should look: `debugger` for a code defect, `ops` for the server or environment.

Write the summary now, in two or three sentences a reporter can act on: what you found, from which tasks, and what happens next. A report that is only a doubt (`suspicious`, `other`) may well end as `one-off` or `not-reproduced`; do not confirm to be polite.
