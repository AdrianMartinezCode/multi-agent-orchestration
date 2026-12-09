# 0115. Thread summary fields and the workflows read API

- Status: accepted
- Date: 2026-12-09

## Context

The operator-console redesign (steps 3 and 7 of its design) needs two server changes before the page can use them. The thread list shows cost, who is working, what waits on the human and whether a thread failed, and `GET /api/threads` had none of it. The page also has no view of workflows ([0108](0108-workflows.md)), and the server has no route for them; `pnpm cli workflows` is the only listing.

## Decision

**Thread summary** (`src/store/thread-stats.ts`; `ThreadSummary` in `GET /api/threads`):

- `costUsd`, `budgetUsd`. A thread's cost is `max(sum of its turns' costs, sum of its tasks' costs)`, never the two added. Each committed turn in a task's thread adds its cost to the task and to every task above it (`settleAfterCommit`), so a task's cost already holds the turns of its thread, and adding the two counts each turn twice. The larger of the two covers a thread with only turns, only tasks (an ancestor's cost includes subtasks whose turns sit in other threads), or both. It is left out at 0. `budgetUsd` is the sum of the budgets of the thread's tasks and is left out when none has one.
- `activeAgents`: agents with a queued or running message in the thread, in message order (not `human`, not `external:*`). `lastAgent`: the agent of the newest committed turn.
- `needsYou`: pending questions plus pending approvals in the thread.
- `failed`: a message is dead and no later message to that agent finished, or a task of the thread failed. A retry that succeeds clears it, so a thread is not red for ever after one bad turn.
- `workflow` and `step` are added by the route, not the store (see the addendum).

**Workflows read API** (`src/server/workflows-route.ts`):

- The listing logic moves from `src/cli/workflows-command.ts` to `src/workflow-list.ts` (`listWorkflows(agentsDir)`), and the CLI prints the same output from it. One source for the CLI and the page, so they cannot disagree about owners, attachments or load errors.
- `GET /api/workflows` returns `{ workflows, errors, unresolved }`. A row is `{ name, owner, ownerId?, description?, files, subWorkflows, attachedBy, errors }`: `files` and `subWorkflows` are counts (0 for a folder that fails to load), `errors` holds that folder's own messages, and the top-level `errors` (`{ file, message }`) and `unresolved` (`{ by, name }`) are the CLI's. The row has no folder path.
- `GET /api/workflows/:name` returns the row plus `dir`, `body` (`WORKFLOW.md` without frontmatter) and `steps`. A step is a file at the root of the workflow, not in a group and not a sub-workflow's: `{ id, order?, title, agent?, gate?, next? }`, with `id` the file name and `title` its description, in router order (`order`, missing last, then name). Unset keys are absent. A workflow with no root files (a runbook) has no steps. A folder that fails to load answers 200 with its `errors`, `body: ""` and `steps: []`, so the page can show the error text; an unknown name answers 404 `{ error: "no workflow '<name>'" }`.
- A name that two owners share answers with the first in list order (shared, then agents, then teams). Nothing in the page's addresses can tell them apart yet.
- Everything is read from disk on each call, like `read_workflow`; no cache, no new table. Runs and the current step are not stored (derived from tasks, see the addendum).

Rejected: adding task cost to turn cost (double count); a `steps` list that includes group files and sub-workflows (the page draws a sequence, and those are reference material); a 404 for a broken workflow (the page would show "not found" where the file name and the problem are known).

## Addendum: attachments, runs and the current step (step 8)

Nothing is stored; a task is about a workflow when its input starts `Workflow: <name>` (`dev-change`'s task template writes `Workflow: dev-change, file: spec.md`, so a trailing `,;:.` is cut from the name). `src/workflow-runs.ts` derives the rest when a route serializes.

**The step rule.** For an open task (not completed, failed or canceled), take the agent of its newest open subtask (`parentTaskId` is the task, state not final, last created), or the task's own agent when it has none. The step is the root step of the workflow whose `agent` is that agent, only if exactly one step names it. No step when none does, when two do (`build` and `fix` are both `builder`: the task cannot say which), when the workflow is missing or broken, or when the task is over. Only direct subtasks count, and a subtask of an agent in no step hides the parent's own agent: the rule never falls back past an open subtask. The workflow's steps are those of the first workflow with that name in listing order (the collision caveat above).

**Shapes.**

- `Task` (`/api/tasks`, `/api/tasks/:id` with its `children` and `chain`, and the task the POST routes answer) gains `workflow?` and `step?` (a step id), left out when absent. `get_task` and the other agent tools do not carry them.
- `GET /api/workflows/:name` gains `runs: [{ task, title, state, costUsd, budgetUsd?, step?, stepIndex?, steps, thread, createdAt }]`, newest first. `stepIndex` counts from 1 and `steps` is the number of root steps, so the chip reads `review 3/5`. `title` is the first line of the request: the input without the `Workflow:` header and `Workspace:` lines. A broken workflow has `steps: []` and still lists its runs.
- A run is the first task of a workflow: a task whose parent also names the same workflow is one of its steps (the lead hands each step out with the same header) and is not listed, though its own row still carries `workflow` and `step`.
- `GET /api/threads` adds `workflow` and `step` to a thread from its newest task that names a workflow (tasks live in `task:<id>` threads). A thread with none has neither key.
- `workflows: string[]` on each `GET /api/teams` entry (the team's attached workflows that resolve) and on `GET /api/agents/:id` (the agent's own and its team's, once each); names that resolve nowhere are left out. `GET /api/agents` cards gain `workflows?: [{ name, steps }]`: each workflow the agent reads in which a step names it, with those step ids; the key is absent when none.

Rejected: an `explicit step` parameter or reading the `file:` hint of the open subtask's input (it would tell `build` from `fix`, but the design derives from agents and agents may omit it; a later step can add it); a run table (the design's out of scope).

## Addendum: run counts on the list rows (step 9)

The Workflows view lists every workflow with "2 running · 7 runs", and fetching each detail for that would be one request per row. Each row of `GET /api/workflows` gains `runs` (the runs the detail would list: first tasks of the workflow, not a step's subtask) and `running` (those not completed, failed or canceled), both 0 when nothing names the workflow. `RunReader.counts()` reads the workflow tasks once and does not derive steps, so the list costs one query. The detail keeps `runs` as the list itself and has no `running`; its length is the row's `runs`.

A run only has a step while it is open (the step rule above), so a finished run's step chip is empty in the page, where the design drew `finish 5/5`; a stored step would be needed for that and is out of scope.

## Addendum: the metrics roll-up (step 11)

`GET /api/metrics?by=agent|thread|task|model&scope=all|thread:<id>|agent:<id>|task:<id>&since=1h|24h|7d|30d|<ISO>` answers `{ summary, rows }`; `by` defaults to `agent`, a bad `by`, `scope` or `since` answers 400, an empty range answers zeros and no rows. The SQL is in `src/store/metrics-facts.ts` and the grouping in `src/store/metrics-rollup.ts` (`Store.metrics`); the route is `src/server/metrics-route.ts`. The step-12 additions are in the next addendum.

**Cells** (the summary, and each row, which adds `key`, `models`, `context?` and, by agent, `configured?`): `costUsd`, `budgetUsd?`, `turns`, `agents`, `failedTurns`, `attempts`, `fallbacks`, `tokens {in, cached, out}`, `durationMs {p50, p95}`, `peakRssBytes?`, `cpuSeconds?`. Optional ones are absent, not 0, when nothing reported them (budget: no task has one; memory and CPU: no Claude turn).

- **Time.** A turn counts at `turns.created_at`, a dead message at `messages.updated_at`, a task by `tasks.updated_at` (a task's cost and budget are cumulative and cannot be cut by time, so a task counts whole when it changed in the range).
- **turns** is committed turns plus dead messages, so `failedTurns` is a part of it and the page can show a rate. A dead message is `status = failed` with `attempts > 0` (a message cancelled before it ran is not a failed turn), to a real agent. Unlike the thread's `failed` flag, a later success does not clear it: the roll-up counts what happened.
- **attempts** adds, over the committed turns' `model_call` steps (`turn_steps.data_json`), the length of each call's `attempts` (a chain's candidates, ADR 0062), or 1 for a call with none, to `messages.attempts` of the dead messages. **fallbacks** counts candidates after the first with outcome `ok`: a call answered by the second candidate is 1, a first-try answer or a call where all failed is 0. A turn with no stored steps adds none.
- **durationMs** is the nearest-rank p50 and p95 over committed turns that stored metrics (0 with none). **tokens**, **peakRssBytes** (max) and **cpuSeconds** (sum) come from `turns.metrics_json`. `models` lists the models that answered, in order first seen; `context` is the last turn that reported one (`used`, and `window` when known); `configured` is the agent's `model:` from `agent.md`, a chain as written (`a > b`).
- **Cost.** By thread or task, and for the summary of any scope but an agent's, a thread's cost is `combinedCost(turns, tasks)` from `thread-stats.ts`, the same function as the thread list, so the list and Metrics agree and a task's cost is never added to its turns'. By agent or model it is the sum of the turns' costs (a task holds other agents' turns), and the summary of an `agent:<id>` scope is that agent's turns. So where a task's cost is larger than its turns', the summary is larger than the sum of the agent rows by the difference (the cost of turns that are in other threads or were not recorded); otherwise the two are equal.
- **by=task** has a row per task, from the turns in its thread (`task:<id>`) and the tasks that changed in the range; turns in threads that belong to no task are not in these rows, but are in the summary. **by=model** groups committed turns by `metrics.model`; turns with none and dead messages are in the summary only.

## Addendum: metrics series, failures, budgets and turns (step 12)

`GET /api/metrics` takes `&bucket=30m|1h|1d` (400 for anything else) and then also answers `series`, `failures` and `budgets`; without `bucket` the answer is the step-11 one. The code is `src/store/metrics-series.ts`, over the same facts as the roll-up.

- **series** is `[{ at, costUsd, turns, failed }]`, oldest first, one point per bucket with the empty ones present as zeros so the x axis is even. `at` is the bucket's start in UTC (an hour bucket is `…T11:00:00.000Z`, a day bucket is UTC midnight); a fact exactly on `at` is in that bucket. The range runs from the bucket of `since` to the bucket of now, or from the first fact to the last when there is no `since`. `turns` includes `failed` (as in the summary), `failed` counts dead messages, and `costUsd` is turn cost only: a task's cost is cumulative and has no time, so the series total can be smaller than the summary's cost. No turns and no dead messages in range gives `[]`, not an error. A range that needs more than 2000 buckets answers 400.
- **failures** is `[{ at, kind, agent, thread, text }]`, newest first, at most 50 (`summary.failedTurns` is the total). `kind: "delivery"` is a message that died (`text` is its last error, or "failed"); `kind: "turn"` is a turn that did commit but whose message had a failed try first (`text` is that error). Only deliveries count in `failed` and in the red windows of the chart.
- **budgets** is `[{ task, costUsd, budgetUsd }]` for the tasks in range that have a budget, the most spent first. The thread-scope total can be larger than the sum of the agent rows when a task's cost is larger than its turns', so a page must not assume the two are equal.
- `GET /api/metrics/turns?agent=&thread=&since=&limit=50` answers `{ rows }`, newest first, `limit` 1 to 500 (400 otherwise). A row is one committed turn or one dead message: `message`, `agent`, `thread`, `at`, `failed`, `attempts`, `fallbacks`, and, when the turn stored them, `model`, `tokens {in, cached, out}`, `costUsd`, `durationMs`, `context {used, window?}`, `rssBytes`, `peakRssBytes`, `cpuSeconds`; `error` is the message's last error (a dead message always has one; a turn has one when an earlier try failed). A dead message has no model, tokens or duration.

## Consequences

- The thread list can show a cost, an active agent and a failed chip from one request, without fetching tasks or turns per thread.
- The cost rule hides spend in a thread whose tasks report less than its turns, and the reverse; it never overstates. A thread's total in Metrics (step 11) must use the same rule or the two screens will differ.
- The listing reads every workflow folder per request; the folder count is small, and `loadWorkflow` is already read fresh on every `read_workflow`.
