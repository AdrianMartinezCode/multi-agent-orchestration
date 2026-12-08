# 0090. Cancelling task trees, reading tasks, and the ops agent

- Status: accepted
- Date: 2026-12-08

## Context

An outside session (`external:desktop`) cancelled an `ml-planner` task and started a new one. The new planner's first subtask sat `submitted` for 12 minutes: the old planner's two subtasks (`model-evaluator`, `data-generator`) were still `working` and held those agents' `max_concurrent_tasks` slots. Three gaps made this possible and left the caller stuck:

1. **Cancel did not reach subtasks.** Cancelling a task ([0065](0065-tasks-on-the-queue.md)) failed its own thread's messages only. Its subtasks kept running, and their notices went to a thread nobody would read. A task that failed the same way left its subtasks running too.
2. **Only a task's own caller could cancel it.** The subtasks were created by the planner, so `cancel_task` from the outside session said "no task created by you", although `get_task` already let it read them ([0066](0066-external-orchestrators.md)). Only the human could stop them, from the page.
3. **Callers could not find subtasks.** No tool listed a caller's tasks or a task's subtasks; their ids appeared only on the page. Agents had no read tools for tasks at all.

Also, a cancel decided inside an agent's turn (its `cancel_task`, committed with the turn) marked the thread's messages failed but never aborted a turn already running there.

The human also asked for an agent that answers questions about this system, handles such operations, and gets bugs fixed.

## Decision

- **Cancelling a task cancels every open task below it**, and their queued and running messages, with the error `canceled with task <id>`. This holds for every path: a caller's `cancel_task`, the human's Stop on the page or `pnpm cli cancel`, and a task that fails. Subtask callers are not told, since each is a task above that ended too. The task cancelled directly still notifies its caller as before.
- **`CancelRegistry.follow(events)`** aborts the running turns of every `thread_cancelled` event, so a cancel from a turn's commit or a failed task stops running work too.
- **A caller may cancel and read a task it created, and any task below one** (`own` or `below`). The relation is computed in TypeScript and the gate decides on the term `cancel_task(Rel)` / `get_task(Rel)` (`own | below | other`). `other` is allowed only for an agent with the new frontmatter field **`manages_tasks: true`** (fact `manages_tasks/1`, rule `manages_tasks/1`). Cancelling another's task is risky: it asks in a tainted thread.
- **Task read tools.** Outside sessions get `list_tasks` (their tasks and everything below, open ones by default), and `get_task` now returns `subtasks`. Agents get `get_task` and `list_tasks` too (native tools and agentbus); `list_tasks(all: true)` (`list_tasks(all)` in the gate) needs `manages_tasks`. Both read only, so they answer at once instead of at commit.
- **`accepts_tasks_from: ["external:*"]`** takes tasks from any outside session and from no agent (`accepts_task/2` in `rules/gate.pl`).
- **The `ops` agent** (`agents/ops`): a Claude agent (`sonnet`) working in this repo, read-only. It answers from `docs/`, `rules/` and `src/`, lists and inspects every task (`manages_tasks: true`), and cancels the tasks its caller named or confirmed. It takes tasks only from the human and outside sessions (`["human", "external:*"]`), never from an agent, because it can stop anyone's work.
- **Ops hands bugs on as tasks, not messages, and does not fix code itself.** A symptom it can show goes to `debugger` (root cause and a fix on its own branch with a reproduction test); a change of behaviour or design goes to `lead` (spec, the human's approval, build, review). It asks its caller to confirm first, since both cost money. Its `rules/operate.pl` denies edits and tasks to any other agent. Its `max_budget_usd: 16` leaves room for the lead's cap of 14 under the budget split ([0067](0067-delegation-guards.md)).

Why tasks and not a message to the lead: a message is fire-and-forget, with no state, result, budget or cancel; a task has all of them, and the human sees it on the page. Why `debugger` and not always `lead`: most operational bugs are a symptom to reproduce, which is the debugger's job at a $3 cap; the lead's flow (spec and approval) pays off only for a real change of behaviour. Keeping ops read-only keeps `builder` and `debugger` the only writers ([0076](0076-dev-agent-roster.md)).

## Consequences

- An outside session can unstick its own runs: `list_tasks`, then `cancel_task` on any subtask, or cancel the top task and everything below stops.
- Cancelling the wrong top task now stops more work at once; the state of each subtask says why (`canceled with task <id>`).
- Every agent's tool list grows by two task read tools.
- `manages_tasks` is a broad permission. Give it only to agents that take work from the human and outside sessions alone; the folder test does not check that.
- Ops sees tasks, not threads, approvals or questions; it points the human to the page or `pnpm cli log` for those. A read tool for them can come when a real run needs it.
