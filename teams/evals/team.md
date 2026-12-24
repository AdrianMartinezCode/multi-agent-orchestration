---
name: Evals
eval_profile: team
description: Reviews how agents and teams are doing from their scorecards and traces, turns failures into eval cases, runs suites, and brings the human one batch of proposals. Use to review a target, or when the weekly review fires.
lead: eval-lead
members: [eval-designer, eval-auditor, eval-judge]
workflows: [eval-review, eval-investigate]
---
The steps are in the `eval-review` workflow, or in `eval-investigate` for a behaviour report. The lead reads the scorecards, routes each step to the member that owns it, and asks the human once, for the whole batch of proposals and case changes. The members have not seen the conversation, so the lead gives each the full input.

- `eval-designer` reads the tasks the lead names, labels each failure with `record_finding`, and writes cases for them on its own branch. It edits only the evals folders.
- `eval-auditor` checks the team's work: a judge against the human labels, a case against what it claims to grade, a proposal against its evidence. It edits nothing.
- `eval-judge` grades one item against one rubric and answers with a verdict. It has no other tool, and no one but the lead and eval runs hands it a task.

Held-out cases are outside every checkout and the gate denies every agent a read of them, the team's members included. Each approved proposal becomes a task for the lead that owns its target, and the lead of this team re-runs the suite to mark it confirmed or refuted.
