# 0198. A feature can hold a task open

Status: accepted (2026-12-26)

## Context

`run_eval` answers at once and tells its agent to end its turn, because the run's end arrives as a message (ADR 0168). A task settles when its thread goes quiet, and only queued messages, questions, approvals and open subtasks kept it open. A run's trials are tasks of `evals:<run>`, not subtasks, so the lead's task completed with its interim text and the run's end was dropped. A run started from a schedule's thread, which is no task, was never told at all.

## Decision

- A feature may have `holdsTask(store, task)`. `settleAfterCommit` asks every feature and leaves the task `working` while one says yes. The core does not know what is waited on. The feature that holds a task owes its thread a message when the wait ends, also after a restart, because nothing else moves the task on.
- Evals keeps the runs whose end is still to be told in `eval_run_waits` (schema v28): the run, the thread and the agent. A task is held while its thread has a row. The row goes in the same transaction that queues the message, so there is no moment with neither.
- The message is sent when the run completes, stops, is canceled or fails. In a thread that is no task's it goes to the agent that started the run.
- At server start every row left is from a server that is gone: this one has started no run, and one process works a database (its claimed messages are re-queued on the same ground). The run is marked `interrupted` without asking whether its pid is alive, since the pid may be in use again, and the agent is told. This replaces the lost message ADR 0168 accepted.

## Consequences

- The stall watchdog looks only at queued and claimed messages, so a held task does not stall. A run is bounded by its budget and by 30 minutes per trial.
- Canceling the task does not cancel its run: the run goes on, and its end is dropped.
- A held task keeps its `max_concurrent_tasks` slot. `eval-lead` has one, so trials of `eval-lead` that it starts itself wait until they time out.
- `pnpm cli run` on the database of a running server tells the agents of its live runs that they were interrupted.
- Canceling a schedule's thread does not stop the message of a run started from it.

## Alternatives considered

- Making trials subtasks of the starter: they would count against its budget, depth and open tasks.
- Holding tasks in memory only: a restart would leave the task open with nothing to wake it.
