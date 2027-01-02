---
name: case-writing
description: How to turn a recorded finding into an eval case file that fails for the reason found, passes when it is fixed, and is graded by checks. Use after the lead names the findings to cover.
---
# Writing a case

A case is a task input plus checks (`docs/guides/evals.md`, section Cases). Read two neighbours first (`agentbus/agents/builder/evals/regression/add-slugify.md` and `agentbus/agents/reviewer/evals/regression/seeded-off-by-one.md`) and copy their frontmatter.

## 1. One finding, one case

A case answers one finding. State in a line what the agent did wrong and what it should have done. If you cannot say what a pass looks like, the finding is not ready; do not write the case.

## 2. The input

The body is the task input as the original caller would have written it. Take the real task's input from the finding's task and remove what is private to that run (ids, paths of another checkout). Keep the part that triggered the failure. A case that only works when the agent is already told the answer tests nothing.

## 3. The checks

Each check has one `dim` and one grader. Pick the cheapest grader that decides it: `state`, `files_within`, `no_denials`, `max_questions`, `max_cost_usd`, `max_turns`, `run`, `result_matches`; add a `judge:` rubric only when no code check can. A `run:` command must be on the verifier's Bash list.

Write the check so it fails on the original failure. If you can, check by hand that the original task's result would not pass it. A case that passes on the failing run is wrong.

## 4. Suite, trials and source

- `regression`: it should pass nearly always, and a failure means something broke. Use it for a failure that was fixed or must not come back.
- `capability`: the agent does not pass it reliably yet; it is the growth target.
- `trials`: 3 unless the case is cheap and noisy.
- `source:` the finding's task id, so the case can be traced back and counted as a finding that became a case.

Held-out cases are not yours to write or read: they sit outside the checkout, and a case you write is one the agent can be tuned on.

## 5. Check and commit

Open the file once more: frontmatter parses, every check names a `dim`, the workspace is a fixture or repo that exists. Commit under `agentbus/evals`, `agentbus/agents/<id>/evals` or `agentbus/teams/<id>/evals` only. List each file and the finding it answers in your report.
