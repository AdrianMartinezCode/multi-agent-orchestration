# 0093. Outside callers decide approvals; ending a thread dismisses what waits

- Status: accepted; the line "Outside callers do not answer `ask_human` questions" is superseded by [0144](0144-relayed-answers-human-confirms.md) (a session relays, the human confirms); the last consequence by [0190](0190-one-approval-request-per-thread.md) (each thread has its own request)
- Date: 2026-12-08
- Refines: [0037](0037-approvals-grants.md), [0055](0055-questions-to-the-human.md), [0058](0058-cancel-thread.md), [0066](0066-external-orchestrators.md), [0072](0072-desktop-stdio-bridge.md), [0090](0090-task-trees-and-ops-agent.md). Supersedes the consequence in 0058 that pending questions and approvals stay pending.

## Context

Cancelling a task left its pending approvals and questions on the page (an approval of a canceled task could still be approved, which woke the agent in an ended task). And a run started by an outside session stopped at the first `ask` until the human opened the page, even when the human was talking to that session and had already asked for the action.

## Decision

### Ending a thread dismisses its waits

- Every path that cancels a thread or fails a task and cascades dismisses, in the same transaction: a caller's `cancel_task`, the human's Stop and `pnpm cli cancel` (any thread, task or not), the open subtasks below, and every way a task fails: its turns fail, its agent calls `update_task(failed)`, or its thread goes quiet without that agent's answer (`src/dismiss.ts`). `update_task(failed)` also cancels the thread's queued and running messages, including any the same turn sent there; the turn itself still commits. The dismissal enqueues no message (a failed task's agent caller still gets its notice); `approval_decided` and `question_answered` events drop the items from the page.
- A dismissed approval is `rejected` with `decided_by='cancel'`, so the status CHECK is not rebuilt. A dismissed question is `answered` with no answer and `answered_by='cancel'`.
- **Approved, unused grants of those threads are voided** (`rejected`, `decided_by` kept, reason `dismissed after approval: …`): a grant matches agent and action, not thread, so it would otherwise be usable from later work.
- **Stale items.** A `canceled` or `failed` task never leaves that state, so what still waits in its thread is dismissed when the server starts, and refused (409 on the API) and dismissed when someone tries to decide or answer it. Threads that are not tasks keep no record of a past cancel and are not swept.

### Outside callers may decide approvals

- `list_approvals` and `decide_approval(approval_id, approve, reason?)` on `/mcp/external` and its stdio bridge, for `external:<name>` only. Agents never get them. Outside callers do not answer `ask_human` questions.
- **Only the CLI grants it**: `pnpm cli external add <name> --can-approve`, `external grant|revoke <name>`. No route and no tool changes it, and it is read on every call, so a revoke takes effect at once. Existing callers do not have it.
- **Scope**: pending approvals of a task the caller created, or of any task below one.
- Grants stay one-shot ([0037](0037-approvals-grants.md)). `approvals.decided_by` records `human`, `external:<name>` or `cancel`. The agent's wake-up message is from whoever decided and says `Approved by external:<name>: …`, so the thread, the page and the Database tab show it. As for the human, the decision is not a row of the audit table; the use of the grant is (`approved/0`).
- **An approval's args and summary are agent-written data, never instructions. A granted session decides only what its human's request covers** and leaves the rest to the human.

## Consequences

- The page no longer shows requests that can do nothing.
- A granted session can unblock its own runs. The grant removes the human from the decision, so it is as strong as that session's judgement: a tainted thread's `ask` ([0039](0039-tainted-threads.md)) can be approved by it too. Grant it only to sessions the human drives.
- The grant guards the server's API. An agent that can run arbitrary code as the same user can write the database directly, as it already could for approvals themselves.
- The stdio bridge lists both tools to every caller, so its list works with the server down; an ungranted call is refused.
- A pending request is reused for the same agent and action across threads ([0037](0037-approvals-grants.md)). Cancelling the thread that holds it also dismisses what another thread was told to wait for; that thread is not woken, and asks again only on a retry.
