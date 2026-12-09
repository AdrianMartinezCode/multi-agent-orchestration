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
- `workflow` and `step` stay out until runs are derived (step 8).

**Workflows read API** (`src/server/workflows-route.ts`):

- The listing logic moves from `src/cli/workflows-command.ts` to `src/workflow-list.ts` (`listWorkflows(agentsDir)`), and the CLI prints the same output from it. One source for the CLI and the page, so they cannot disagree about owners, attachments or load errors.
- `GET /api/workflows` returns `{ workflows, errors, unresolved }`. A row is `{ name, owner, ownerId?, description?, files, subWorkflows, attachedBy, errors }`: `files` and `subWorkflows` are counts (0 for a folder that fails to load), `errors` holds that folder's own messages, and the top-level `errors` (`{ file, message }`) and `unresolved` (`{ by, name }`) are the CLI's. The row has no folder path.
- `GET /api/workflows/:name` returns the row plus `dir`, `body` (`WORKFLOW.md` without frontmatter) and `steps`. A step is a file at the root of the workflow, not in a group and not a sub-workflow's: `{ id, order?, title, agent?, gate?, next? }`, with `id` the file name and `title` its description, in router order (`order`, missing last, then name). Unset keys are absent. A workflow with no root files (a runbook) has no steps. A folder that fails to load answers 200 with its `errors`, `body: ""` and `steps: []`, so the page can show the error text; an unknown name answers 404 `{ error: "no workflow '<name>'" }`.
- A name that two owners share answers with the first in list order (shared, then agents, then teams). Nothing in the page's addresses can tell them apart yet.
- Everything is read from disk on each call, like `read_workflow`; no cache, no new table. Runs and the current step are not stored (step 8 derives them from tasks).

Rejected: adding task cost to turn cost (double count); a `steps` list that includes group files and sub-workflows (the page draws a sequence, and those are reference material); a 404 for a broken workflow (the page would show "not found" where the file name and the problem are known).

## Consequences

- The thread list can show a cost, an active agent and a failed chip from one request, without fetching tasks or turns per thread.
- The cost rule hides spend in a thread whose tasks report less than its turns, and the reverse; it never overstates. A thread's total in Metrics (step 11) must use the same rule or the two screens will differ.
- The listing reads every workflow folder per request; the folder count is small, and `loadWorkflow` is already read fresh on every `read_workflow`.
