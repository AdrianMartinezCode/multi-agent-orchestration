# 0065. Tasks ride on the message queue; task tools for agents

- Status: accepted
- Date: 2026-12-06

## Context

[ADR 0063](0063-standalone-agents-and-external-orchestrators.md) lets agents and outside sessions hand an agent a task and hear back when it ends or needs input. [ADR 0064](0064-task-store-event-log.md) stores tasks and their events. A task's work still has to be scheduled, retried, limited, cancelled and shown on the page, which the queue, dispatcher, gate and page already do for messages.

## Decision

- **A task runs as messages in its own thread, `task:<id>`.** Creating one writes the task and enqueues a `kind: "task"` message from the caller to the agent, body `Task <id> from <caller>:` and the input, `hops` 0. Retries, cancel ([0058](0058-cancel-thread.md)), the turn limit, instances ([0049](0049-instances-and-agent-kinds.md)) and the page work as for any thread.
- **Four tools** for every agent (native, and Claude through agentbus): `create_task(agent, input)`, `update_task(state, message)` with `input-required`, `completed` or `failed`, `reply_task(task_id, message)`, `cancel_task(task_id)`. Like sends, their effects are held with the turn and applied in its commit transaction ([0014](0014-atomic-turn-commit.md)); `create_task` answers with the new id at once.
- **Structure before policy.** Before the gate, TypeScript refuses an action on the wrong task: only the task's agent updates it, from its thread; only its caller replies (when `input-required`) or cancels; nobody hands a task to itself.
- **Gate.** `create_task(To)` is allowed by `accepts_tasks/2` when `To` lists the caller, or `*`, in the new `accepts_tasks_from:` frontmatter key; unset accepts nothing. In a tainted thread, a task for a Claude agent asks, like a send to one ([0039](0039-tainted-threads.md)). `update_task`, `reply_task` and `cancel_task` are allowed by `own_task/0`, since the check above already settled whose task it is. Delegation guards come in iteration 11, E3.
- **States follow the runs.** A turn starting for the task's agent moves it `submitted → working` and appends `run.started`. When a turn in the thread commits and the thread has nothing queued or claimed and no pending question or approval, the task completes with that turn's output if it was the task's agent's turn, or fails ("the thread went quiet") if another agent's. `update_task` overrides this. A turn that does not commit appends `run.done` with its status; once nothing is left in the thread, the task fails with the error. A released message that used its last attempt is failed at once, so the task fails with the real error. The human cancelling the thread cancels the task. Tool calls in the thread are stored as `tool.called` events by a listener on live events.
- **An agent caller hears back in its inbox**: a `kind: "reply"` message from the task's agent, in the thread it created the task from, with `cause` and `replyTo` the creating message: `Task <id> (<agent>) completed:` and the result, `failed: <error>`, `was canceled.`, or `needs input:` with the question and how to answer. These notices are posted by the server and not gated. The human and outside sessions read tasks instead (E2, E6).

## Consequences

- No second scheduler: everything that applies to threads applies to tasks.
- A task's agent can talk to other agents in the task's thread; their replies keep the task open until the thread is quiet.
- Completion depends on the thread going quiet, so an agent that forgets `update_task` still completes with its final answer; one that sends a message and ends its turn keeps the task open until the reply's turn.
- Results arrive as ordinary messages, so the caller's next turn sees them in its history with no new context code.
