# 0168. Evals: fixes from the first real review

- Status: accepted
- Date: 2026-12-19

## Context

The first `eval-review` on the live database ([first run](../research/evals/first-run.md), task t_16825d54) worked end to end for $5.76:
- it found a taxonomy of 8 failures;
- it wrote a case from a real task;
- a re-run refuted the review's own hypothesis about the builder;
- the human approved one proposal.

It only got there because the coordinating session did four things the evals team could not:
- picked the task ids;
- updated the server checkout so a new case could run;
- watched a run to its end;
- read the label queue.

[ADR 0162](0162-evals.md) §6 wants the team to run a weekly review on its own, so each of those gaps is a fix.

## Decision

Small fixes inside `src/features/evals`, each with a test:

1. **`sample_tasks(target, since, n)`**, read-only, for the evals team. It returns task ids of an agent or team weighted to failure signals: failed, cancelled, timed out, stalled, retried or rated below good. A few completed tasks are added for contrast, with each task's signal. It replaces asking for `manages_tasks`, which would also let the team cancel any task. Holdout trials are excluded, as `get_task_trace` already does.
2. **`run_eval(…, ref)`** reads the target's case files from a git ref of the server repository (`git show <ref>:<path>`), not only from the checkout. A designer's branch can then be run before it lands. Runs record the ref and the tree they used; `gitSha` becomes the commit the cases came from, not the last commit touching the target's folder.
3. **A run's end reaches its starter.** When a run ends, the agent that started it gets a message in that task's thread with the run's totals, so the lead can stop polling. Add `cancel_eval_run` for the run's starter.
4. **`propose_change`** accepts a case-only batch: case changes without a behaviour proposal need no evidence run, and still go through the human's one question.
5. **`get_task_trace` keeps the head, the tail and every failed or denied step** of a long trace, marks what it dropped, and takes an `offset` to read the rest.
6. **`list_label_queue`**, read-only for the evals team: counts by rubric and the oldest items, so the review's question can tell the human what waits.
7. **The judge sample runs judge tasks in parallel**, up to the server's parallel limit, and in the server rather than in the CLI process.

The eval-designer rule the human approved (run a case against its fixture before committing it) goes through task t_c197b150, not this ADR.

## Consequences

- The weekly review can run with no help from a session: it samples its own evidence, runs unmerged cases, waits for runs, and reports the label queue.
- **Reading cases from a ref** puts agent-written case files in the runner's input before review. The runner already treats a case as data run against a fixture copy, and the gate still decides every trial's actions.
- **Watch:**
  - whether the weighting in `sample_tasks` over-picks timeouts, which dominate the builder's signals;
  - whether the first calibration (about 40 labels per rubric) agrees with the judge well enough to count.

## As built

Built through `team:dev` (task t_6cd658db, reviewed with no blocking findings). Where it differs from the decision above:

- **Judge sample:** it runs in the server, up to the server's parallel limit, only through the agent tool `judge_sample`. `pnpm cli evals judge` still runs in the CLI process with 4 at once.
- **Core change:** two lines outside `src/features/evals` pass the server's `parallel` limit through (`src/core/app/task-service.ts`, `src/main/stack.ts`).
- **`ref`:** it is on the agent's `run_eval` only, not on the external MCP tool, the CLI or the page. Fixtures still come from the server checkout.
- **Restarts:** a run interrupted by a restart sends no run-end message; it is marked `interrupted` as before.
- **Case-only proposals:** they are recorded and approved, but nothing applies them, so the lead still merges the designer's branch.
- **`get_task_trace`:** it keeps denied steps; the audit has no "failed" step to keep.
