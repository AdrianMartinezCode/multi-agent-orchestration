---
name: eval-review
description: "Reviews how an agent or team is doing: scorecards, error analysis, findings, cases, runs, conclusions, one batch of proposals for the human, then a re-run to confirm."
---
You run this workflow as the eval lead. Take the files in order: `scorecards`, `weakest`, `error-analysis`, `findings`, `cases`, `runs`, `conclusions`, `propose`, `confirm`. The steps are the same for every review; only the target changes, so there is no planner and no loop.

For each step, read its file, then do it, or hand it to the agent it names with `create_task`. Pass your task's `Workspace:` path as `workspace`, and fill `templates/task-input.md` for the input: the agent has not seen this conversation. Your first line of every input is `Workflow: eval-review, file: <path>`.

The human is asked one thing only: the batch of proposals and case changes (`propose`). It is one `propose_change` call. Nothing else is a question.

A step you cannot finish is retried once with the error added to the input; if it fails again, stop and report. An individual held-out case is never read, named or asked for in any step; only the lead runs the holdout suite as a whole (`confirm`).
