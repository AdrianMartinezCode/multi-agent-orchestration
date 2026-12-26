# 0190. One approval request per waiting thread

- Status: accepted
- Date: 2026-12-26
- Amends: [0037](0037-approvals-grants.md) (when a pending request is reused), [0093](0093-outside-approvals-and-cancel-dismissal.md) (its last consequence)

## Context

A pending request was reused for the same agent and action key, whatever the thread. When two threads of one agent asked for the same action, only the first had a request. The second was told to wait for a decision that woke only the first. If it was a task, nothing in its thread waited on the human, so it ended as `completed` with "waiting for approval" as its result.

## Decision

- A pending request is reused only for the same agent, action key **and thread**. Each waiting thread has its own row, so what already reads approvals by thread (whether a task waits, who is woken, what a cancel dismisses, what the page shows in a thread) is right without a change. No migration.
- The human decides each request. The key leaves out free text (0037), so two requests with one key can differ in what they send, and the same command in two worktrees does different work. Each card shows its own input and links to its thread.
- The grant does not change: one-shot, matched by agent and key, not by thread.

Rejected:
- Every waiting thread recorded on one shared row, one decision for all. The card shows only the first thread's input. Either one approval lets the action run once per thread, some with input the human never saw, or it stays one-shot and every thread but one asks again. It also needs a migration, and a rule for who keeps the request when the first thread is cancelled.
- Deciding every request with the same key and the same input together: the same input is not the same work in another worktree.

## Consequences

- Two threads that ask for the same action show two cards. They can look alike except for the thread.
- Cancelling a thread dismisses only its own request; another thread's stays pending.
- A grant can still be spent by another thread of the same agent, as 0037 accepts. The thread it was meant for then asks again.
