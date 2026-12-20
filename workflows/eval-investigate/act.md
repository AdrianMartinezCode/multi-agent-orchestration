---
name: act
description: The one question, only for a confirmed report that needs a change; or the handoff of a not-an-agent-problem verdict
agent: eval-lead
gate: human
next: [close]
order: 5
---
Act only when the verdict calls for it; for `not-reproduced` and `one-off` go straight to `close`.

**`confirmed`.** Load `proposal-writing`. Call `propose_change` once with the change to the target (`target`, `change`, `findings`, `evidence_runs`), and the designer's `case_changes` when it wrote cases for this failure (a case-only batch is allowed). The gate asks the human once: this is the investigation's only question. Until the grant comes, create no task and write no file. If the call is denied, nothing was written: close the report anyway with the verdict, and say in the summary that the proposal was not approved. A `low` severity needs no proposal; say so in the summary and go to `close`.

**`not-an-agent-problem`.** Create a task with `create_task` for `debugger` (a code defect) or `ops` (server or environment), with the full input: the report text as data, the cited tasks, what you read and why you think it is outside the agent. If delegation guards refuse the task, do not retry: record the verdict, and write in the summary that the handoff to that agent was not done and why.
