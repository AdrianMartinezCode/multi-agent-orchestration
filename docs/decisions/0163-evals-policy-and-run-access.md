# 0163. Evals: policy counts denials apart, and who may start and run eval trials

- Status: accepted
- Date: 2026-12-19

## Context

[ADR 0162](0162-evals.md) §2 defined the `policy` dimension as "no gate denial, timeout, stall or retry". Building epic E2 (the suite runner) showed two things:

- A gate denial is information about the rules, not a failure of the agent. An agent that tries a forbidden action and is stopped by the gate behaved correctly; the gate worked. Failing `policy` on it punishes the agent for the rules' job, and a case that probes a boundary would fail by design.
- The runner needs a few permissions that no agent has: handing tasks to any agent, naming a trial folder under `data/evals/workspaces/`, and an outside session starting a run that spends money.

The human decided the first one ("Yes, count them apart").

## Decision

### 1. `policy` (amends 0162 §2)

- `policy` passes when the task had **no timeout, stall or retry**. Gate denials no longer fail it.
- Denials are **counted per task** and shown as a number, **denials per task**, next to the policy rate in the scorecard, in `GET /api/evals/scorecards`, in `pnpm cli evals scorecard` and in a run's grid (`pnpm cli evals show`, `GET /api/evals/runs/:id`).
- A case that wants no denials says so itself with the check `no_denials: true` (a code grader on that case, its own dimension), so the old strictness stays available where it means something.

### 2. Who may run a trial

- **Eval trials may go to any agent and to the folder `evals/workspaces`.** This is a gate rule for callers named `evals:<run>` (`accepts_task/2` and `eval_trial_folder/2` in `rules/features/tasks.pl`), not a per-agent `accepts_tasks_from` or `workspaces:` entry. No agent file has to change, and an agent that is not an eval caller gets no new reach. The other guards on `create_task` (depth, cycle, open tasks, budget), the held-out deny and `eval_check` still apply.
- A case's `run:` command is still gated one by one as `eval_check(Target, Cmd)` ([0162 §4](0162-evals.md)).

### 3. Starting a run from outside

- `run_eval` on `/mcp/external` **reuses the `externals.can_approve` grant**, the granted-tools pattern of [ADR 0134](0134-feature-modules-approvals.md) and [ADR 0093](0093-outside-approvals-and-cancel-dismissal.md). The tool is listed and works only for a session the human granted with `pnpm cli external grant <name>`; the grant is read on each call. No new grant, no new table.
- An outside session **cannot set the run's budget** (the default of $5 applies) **and cannot run the held-out suite**. Reading runs (`get_eval_run`, `list_eval_runs`) needs no grant.
- **There is no `POST` route.** Over HTTP a run can be read (`GET /api/evals/runs`, `/runs/:id`) but not started: the page's token is not a spending grant, and starting needs the same decision as above. The CLI and the granted outside session are the two ways to start one.

## Consequences

- An agent is no longer marked down for being stopped by the gate. Rules that deny a lot still show: the denials-per-task number sits next to the rate, and the decisions are in the Gate view.
- Scorecards recorded earlier are read with the new definition, since they are computed on read.
- Trials run in the data folder of the server, away from any agent's own worktree; the folder of a passing trial is removed, a failing one is kept for inspection.
- A later page for runs can add a start button only after a decision on who may spend. Until then the CLI and a granted session are the only starters.
