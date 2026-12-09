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

## Consequences

- The thread list can show a cost, an active agent and a failed chip from one request, without fetching tasks or turns per thread.
- The cost rule hides spend in a thread whose tasks report less than its turns, and the reverse; it never overstates. A thread's total in Metrics (step 11) must use the same rule or the two screens will differ.
- The listing reads every workflow folder per request; the folder count is small, and `loadWorkflow` is already read fresh on every `read_workflow`.
