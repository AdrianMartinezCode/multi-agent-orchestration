---
name: classify
description: The lead decides what kind of problem the trace shows
agent: eval-lead
next: [measure]
order: 2
---
Pick the one that fits what you read:

- **The agent did something its definition or skills should have prevented.** A real behaviour problem: a failure label, a missing or ignored rule, a wrong decision. Name the label from the taxonomy (`list_findings` shows those in use) and, when it is worth keeping, have `eval-designer` record it with `record_finding` (give it the task id, target, label and a note).
- **The trace shows nothing wrong, or the reporter misread it.** Go to `verdict` with `not-reproduced` in mind.
- **The failure came from outside the agent**: the server, a tool, the environment, a broken repo or a missing credential. Go to `verdict` with `not-an-agent-problem` in mind.
- **Something went wrong once, and nothing links it to the agent's habits.** `one-off` in mind.

This is a lean, not a verdict: `measure` tests it.
