# 0180. Evals: automatic labelling of judged items by eval-labeller

Date: 2026-12-24. Status: accepted. Built in L2 and off by default. Amends [0162](0162-evals.md) §5 (judges, labels, calibration) and §6 (surfaces).

## Context

A judge stays uncalibrated until its verdicts can be compared with labels, and only the human and a caller's rating gave labels. On 2026-12-24 the live database held 36 judged rows of real tasks and 0 labels. The human has no time to label them.

## Decision

A new agent, `eval-labeller`, labels each judged item (task, rubric). The server makes its tasks; no caller can.

**Agent.** `kind: instantiated`, `labels_evals: true`, `accepts_tasks_from: []`, no worktree of its own. It runs read-only in the judged task's repo (an empty one when the task had none, or its default agent names none). Its rules (`agents/eval-labeller/rules/labeller-only.pl`) are an allow list:

- two tools of its own: `get_label_item` and `submit_label`, offered only to an agent with `labels_evals`;
- `ToolSearch`, and Read, Grep and Glob inside the folder of its turn (not `update_task`: it cannot ask anyone);
- `git log` without patches, `git show` of names, of one file or of named paths, and `git grep` in named paths;
- never `data/`, a database file, `.claude`, `evals-holdout`, `docs/research/evals/`, `docs/plan/evals-labelling/` or the `evals/` folder of an agent or team.

A Claude agent's agentbus call is judged at the hook under its MCP name (`mcp__agentbus__submit_label`) before the action itself, so the allow list names both.

**Blind.** `get_label_item` gives the task's input and result, its tool calls with the gate's decisions, the rubric, the tasks under it and its branch. It does not give the judge's verdict, reason or model, the caller's rating, or anything of the task above.

**Answer.** `submit_label` takes `pass`, `fail` or `unsure`, a rationale and evidence, and no item: the item is the one the task's input names (`Label item <task_id>:<rubric>.`). `pass` and `fail` need evidence; a step must exist in a trace in scope and a result quote must be in the result. `unsure` stores no label, and the item goes to the human.

**One task per item.** A row in `eval_label_jobs`, one per attempt, is written in the same transaction as the task, unique on task, rubric, rubric version and attempt. A restart neither loses an item nor makes a second task. A task that ends without an answer is retried once, then the item is `failed`. A labelling task that asks a question has nobody to answer it: the next round cancels it, and it counts as ended without an answer. One agent label is kept per item: while it is of another rubric version than the current one the item is `queued` again, with the next attempt number. An item has one working job at a time, whatever its version, and an answer at an older version does not replace a label of the current one.

**Requester `evals:label`.** Labelling tasks are requested by it, so sampling, scorecards, signal checks and the inbox drop them as they drop other `evals:*` tasks. Tasks of `eval-judge` and of a labeller are never items, so neither labels the other.

**Labels.** A label carries who wrote it and, for an agent's, the rubric version and model. Among written labels the human's wins, else the latest. An agent's label counts for calibration only against judge rows of its rubric version. A changed rubric queues the item again, and the new label replaces the agent's old one.

**Bounds.** The switch, `maxRunning` (2), `dailyUsd` (5) and `taskUsd` (1) are in the database; the switch is off by default. The dispatcher ticks at server start and every 5 minutes. For the daily cap (UTC day) each running task counts at its full budget, so tasks in flight cannot overrun it. Retries also go on with the switch off. `evals labelling run` ignores the switch and the cap.

**Held-out** items ([0167](0167-evals-holdout-outside-checkout.md)) are not given to the labeller; they go to the human.

**Calibration provenance.** A calibration row gains `humanLabels`, `agentLabels`, `basis` (`human`, `mixed`, `agent`, or null with no pairs) and `agentModels`; scorecard and run JSON gain `calibratedBy`. A caller's rating counts as human. The CLI says when agent labels are behind `calibrated`.

**Trials** write no label: a task with no job row is checked and echoed, nothing is stored.

**Benchmark (L3).** There is no `--target` flag and no shared `evals/cases/` folder. L3 adds one copy of the agent per configuration, each with its own cases in `agents/<copy>/evals/`, and runs `evals run <copy> --trials <k>`. A case's input is `Label item <task_id>:<rubric>.` and its check is `result_matches` on the last line of the answer, `Verdict: pass|fail|unsure`.

## Consequences

- The human no longer has to label every item. "Calibrated" may now rest on an agent's opinion, so it is never shown as checked by the human.
- Every edit of a rubric labels its items again, at a model cost. Items with a human label are left alone.
- Rows judged in suite runs are labelled too.
- The decided setup is Sonnet with full evidence (the whole trace and the repository); the numbers are in the [labeller benchmark](../research/evals/labeller-benchmark.md). A labeller and a judge on one model share blind spots.
- The labeller keeps no memory, as the judge does: it is offered no memory tool and sees no notes, because notes would change its verdicts over time.
- The human's word wins in calibration: a `human` label, then the user's rating (`overall` only), then an agent's label at the same rubric version. A rated item is still labelled by the agent and shows that label, but calibration pairs the rating.
- The human's label queue and its count still list items that have only an agent label.
- **History-read gap.** `git log -p`, a `git show` that prints a diff without safe paths, `git show <rev>:<hidden file>` and a whole-tree `git grep` are blocked. Commit messages stay readable, as does hidden content that was copied or moved to a path that is not hidden, and `--stat` output shows the names of hidden files.
- The item's own trace is not redacted: what the task read or wrote is in it.
- The L3 check reads the `Verdict:` line of the answer, not the argument of `submit_label`, so a disagreement between the two is missed.
- No worktree is made per label.
- New: one agent, two tools, two tables and two columns (schema v27), one dispatcher, two HTTP routes and one CLI command.
