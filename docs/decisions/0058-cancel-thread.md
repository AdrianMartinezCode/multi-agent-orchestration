# 0058. Stopping a thread's flow

- Status: accepted; pending questions and approvals no longer stay pending, see [0093](0093-outside-approvals-and-cancel-dismissal.md)
- Date: 2026-12-02

## Context

The human asked for "a button to cancel the current flow … if by mistake I sent a message". A message may still be queued, its turn may be running, or the turn may already have sent messages to other agents in the same thread. Turns commit their sends, questions and turn record in one transaction at the end ([0014](0014-atomic-turn-commit.md)), so a turn stopped before its commit leaves no messages behind.

## Decision

- **The unit is the thread.** Stop cancels every message of the thread that is still `queued` or `claimed`: the mistaken message and anything its flow has queued since. Finished turns stay finished; effects outside the commit (a Claude agent's file edits in its worktree, memory notes) are not undone.
- **Cancelled = failed with a reason.** The messages become `failed` with `last_error` "cancelled by the human", in one transaction. No new status: the CHECK constraint stays as it is, and the log and page already show failures. Queued messages are never claimed again.
- **Running turns stop.** The dispatcher registers each running turn in a `CancelRegistry` (message id → `AbortController`) and passes the signal to the runner. A Claude turn's `claude` process is stopped (SIGTERM). A native turn stops before its next model round, and before committing.
- **Nothing commits after a cancel, even without the abort:** completing a message needs it to be `claimed`, so a turn whose message was cancelled rolls back its commit. This also covers `pnpm cli cancel <thread>`, which runs in another process and cannot abort the server's turns.
- **Reporting:** runners report a new turn status, `cancelled`, when the message is no longer claimed. The agent goes back to idle, not error. A live `thread_cancelled` event names the cancelled messages, and the chat shows "`<agent>` stopped: cancelled by you".
- **Surfaces:** a **Stop** button under the composer while the selected thread has work (threads report `active`, the count of queued or claimed messages), `POST /api/threads/:id/cancel`, and `pnpm cli cancel <thread>`. No confirmation dialog: the cost of a wrong Stop is sending again.

## Consequences

- A mistaken message can be stopped before it costs a turn, or within seconds of its turn starting.
- Pending questions and approvals in the thread stay pending. Answering one starts the flow again, which is the human's choice.
- A native model call already in flight finishes before the turn stops; its result is thrown away.
