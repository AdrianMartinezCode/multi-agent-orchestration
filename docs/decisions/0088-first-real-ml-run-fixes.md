# 0088. After the first real ML run: commit messages without shell syntax, reviews cover the scored run

- Status: accepted
- Date: 2026-12-08

## Context

The ML agents ([0087](0087-ml-agent-roster.md)) ran end to end for the first time in `~/ml-test-repo`: a small neural network for UCI HAR (smartphone activity recognition, 21 training subjects, the official 9-subject test split held out). One `ml-planner` task (`t_5d1d8f83`, $14.72) handed out nine tasks to all five ML agents and `reviewer`, stopped at its three gates, and had the test set scored once. The run and its audit are in [docs/research/ml-agents/first-run.md](../research/ml-agents/first-run.md). The agents behaved as designed on the points that matter most: no agent but the evaluator touched the held-out folder, the evaluator's two accesses were each held for approval, and the planner reported a failed success bar plainly. Four things went wrong:

- **Commits were denied.** Agents wrote Claude Code's default `Co-Authored-By: … <email>` trailer and multi-line messages; `<`, `>` and newlines are shell syntax to `bash_simple/1`. The curator retried six times and two agents left message files in their worktrees. `builder` and `debugger` share the problem.
- **The scored run was not wholly reviewed.** The leakage review covered the first model branch; the fusion branch that the test scoring used had none (the human read it before approving).
- **The leak check ran in part.** `ml/eval/heldout-works.json` was never published, because the planner told the evaluator not to touch the held-out folder until Gate 2, so the curator could not compare against it.
- **The planner's own turns cost most of the run**: about $9 of $14.72, as each resume carries the whole conversation; little budget was left for a fix round after the test scoring.

## Decision

- **Commit messages are one line per `-m`, with no `<`, `>`, `|`, `;`, `&` or backticks, and no `Co-Authored-By` trailer**, said in the prompts of every agent that commits (`data-generator`, `data-curator`, `ml-engineer`, `model-evaluator`, `builder`, `debugger`). The gate stays as it is: quoting-aware shell parsing is more risk than a prompt line.
- **The planner checks review coverage before Gate 2**: every branch the run to be scored uses has had a `reviewer` pass with the `ml-leakage` lens, and the gate request says which review covered which branch.
- **Stage 1 publishes the held-out works list** with one approved read (ids and fingerprints only), so the curator's leak check runs before any training.
- **The planner keeps a quarter of its budget** for the test scoring and one fix round, and keeps its turns short: ids and paths in hand-offs, the log in `PLAN.md`.

## Consequences

- Agents commit on the first try; no stray message files.
- One more `reviewer` task per experiment branch that reaches Gate 2 (about $0.85 each in this run).
- One more approval at stage 1.
- Moving the planner to a cheaper model is left open until a second run shows whether these prompt changes are enough.
