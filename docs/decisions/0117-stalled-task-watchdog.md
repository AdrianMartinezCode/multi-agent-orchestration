# 0117. A watchdog resumes once or fails a task whose work stopped moving

- Status: accepted
- Date: 2026-12-09
- Supersedes: the "no heartbeats" part of [0036](0036-lease-renewal-deferred.md); leases stay deferred
- Relates to: [0116](0116-task-timeout-resume-once.md)

## Context

A task could sit `working` forever. Two real tasks (t_8880f11d, t_fcf90b41) timed out once, were resumed, and the resumed message was never claimed again: 30 minutes later the task was still `working`, nothing failed, and the caller heard nothing. There is no heartbeat today ([0036](0036-lease-renewal-deferred.md) deferred it and `lease_until` is never written), and the dispatcher's tick does not run while every slot is busy, so it cannot host a check either.

## Decision

- **A progress heartbeat in memory.** `CancelRegistry` already knows which turns run in this process. `start` records a beat; `follow` bumps it on `model_call` and `tool_result` for a registered `messageId`. `turn_metrics` fires every second while the process lives, so it shows liveness, not progress, and does not count. A run's last beat is `lastBeat(id) ?? updated_at` of its message, so a claim with no turn in this process (an orphaned claim) is silent from the time it was claimed. Nothing is written on each beat.
- **A timer in `startStack`**, unref'd, on an interval of `min(60 s, N/4)`, stopped by `close`. `N` is `--stall-minutes` for `serve` and `run`: an integer 0-1440, default 20, `0` = off.
- **Two kinds of stall**, only for a task that is `working` and a message in its `task:<id>` thread:
  - `silent`: the message is `claimed` and the last beat is older than N.
  - `unclaimed`: the message is `queued` with `updated_at` older than N, no message to the same agent is `claimed`, and the registry has a free slot (`size < parallel`). A task still `submitted` is excluded: it waits fairly at `max_concurrent_tasks`.
- **N = 20 is above the runners' 15-minute turn timer**, so a long turn that ends normally, or by its own timer ([0116](0116-task-timeout-resume-once.md)), is never caught. `silent` only fires when the timer did not fire or the claim has no turn.
- **One resume per task, shared with timeouts.** `resumesUsed` counts `run.timeout` events with `resumed` and `run.stalled` events with `resumed: true`. A `silent` stall with no resume used and attempts left resumes the message: it writes `run.stalled`, tells an agent caller ("stalled … and was resumed once"), and aborts any in-process turn with the stall reason. Who puts the message back to `queued` depends on whether a turn runs in this process (`lastBeat` is set). An orphaned claim has no turn, so the watchdog releases it. A running turn keeps its claim: its runner winds down on the abort and releases the message itself (`released`, which adds no second notice), so the dispatcher cannot claim the message again while the old turn is still exiting. A failed stall (below) still marks the message failed at once and the runner reports `cancelled`.
- **Anything else fails the task.** An `unclaimed` stall is never "resumed": it is already queued, and re-queueing changes nothing while the claim path skips it. So it fails at once with the wait named. A `silent` stall with its resume spent fails too. The message fails, `run.stalled` is written with `resumed: false`, and the task is ended as a failed task is ended elsewhere (`endFailedTask`, extracted from `settleAfterFailure` with no change in behaviour): thread ended, subtasks canceled, caller told last.
- **Errors:** `queued <m> min without being claimed`, or `no progress for <m> min`; the task error is `stalled: <that>`.
- **The worktree is kept.** `InstanceInfo.kept` is true for a failed task with a `run.timeout` or a `run.stalled` event.
- **Outside callers** see a `run.stalled` milestone: "stalled, resumed once: …" or "stalled: …".
- `store.activeBefore(iso)` returns queued or claimed messages last changed before `iso`; `CancelRegistry.abort` takes an optional reason.
- Both Claude runners feed the heartbeat: `model_call` is emitted by `TurnStream` (`src/claude/turn-stream.ts`, used by the CLI and SDK runners), and `tool_result` by `decideToolUse` (`src/server/gate-route.ts`, the `/gate` hook and the SDK's in-process hook) and by the agentbus tools.

## Not covered

Messages outside task threads (no caller to tell, no task to fail), a resume note for a stall resume (`resumeNote` stays timeout-only), the page's Timeline and failure card (they show the event through the feed), and the claim bug itself: the watchdog does not touch `claimNext` and works whether or not it is fixed.

The shared resume budget is one-way: `settleAfterFailure` counts only `run.timeout`, so a stall resume followed by a timeout still resumes once more.

## Consequences

- A stuck task fails within about N + N/4 minutes instead of never, and a broken claim path now shows up as failed tasks with a clear error rather than silence.
- A false positive costs one resume or a failed task whose worktree is kept; N is tunable and 0 turns it off.
- A message is released only after its aborted turn has wound down, so the old turn never sees a new claim. A turn that ignores the abort keeps its claim: the next check finds it silent again and fails the task, as the resume was already spent. If the old turn is released and the message re-claimed before the dispatcher's `done` runs, `done(id, signal)` clears only the entry of its own turn, so the new turn keeps its abort controller and heartbeat.
