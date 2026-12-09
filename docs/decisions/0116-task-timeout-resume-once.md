# 0116. A task resumes once after a turn timeout, then fails and keeps its worktree

- Status: accepted
- Date: 2026-12-09

## Context

Both Claude runners stop a turn after 15 minutes and put the message back to `queued` ([0020](0020-routes-and-dispatcher.md), [0068](0068-agent-sdk-runner.md)). A task's message then ran again with the same prompt, up to `DEFAULT_MAX_ATTEMPTS` = 3 times, and a long job usually timed out three times. A timeout looked like any other release, so nothing told the agent to work in shorter turns, the caller heard nothing until the task failed, and `worktrees --prune` could remove the worktree of a failed task that had no commits yet.

## Decision

- **A flag, not the error text.** `TurnResult` and `TurnOutcome` get `timedOut?: true`. Each runner sets it in the callback of its own timer, only when nothing else stopped the turn first, and `releaseOrCancelled` passes it only on a `released` result, never a cancelled one. `Dispatcher.finished` hands it to `settleAfterFailure`.
- **Timeouts are counted per task** with a new task event `run.timeout` (`messageId`, `agent`, `error`, `count`, `resumed`) and `store.tasks.eventsOfType`, since `events()` stops at 200 rows. No migration.
- **The first timeout** leaves the message queued, so the next claim is the resume. The runner puts `resumeNote` before the prompt (finish in short turns, commit your work first) when the task has exactly one `run.timeout` and it was for this message. An agent caller gets an inbox notice that the task was resumed once and needs nothing; the task stays `working`.
- **A first timeout on the last attempt is not a resume.** The `run.timeout` event carries `resumed` (true only when the message stays queued). When the message is already out of attempts it fails with the plain error, the event is still written (the worktree is kept), but the milestone reads "timed out, no attempts left" and an agent caller gets no resume notice.
- **The second timeout** fails the message even with attempts left, and the task with `timed out twice: <error>`. It is ended as `applyTaskOps` ends a failed task: the thread ends (queued work cancelled, waits dismissed), subtasks are canceled, then the caller is told last. This holds even when the thread has other queued work. `DEFAULT_MAX_ATTEMPTS` is unchanged, and a release that is not a timeout behaves as before.
- **The worktree stays.** `InstanceInfo.kept` is true when the thread's task is `failed` and has a `run.timeout` event; `prunable` is then false, so `removeInstance` refuses it, and `pnpm cli worktrees` shows it.
- **Outside callers** see `run.timeout` in `MILESTONES`: "timed out, resumed once: …", then "timed out again: …".

## Not covered

Native and `code` runners (no turn timer), turns outside a task, turns that hang without the timer firing, turns `recover()` re-queues after a restart, lease renewal ([0036](0036-lease-renewal-deferred.md)), and the page's Timeline and failure card.

## Consequences

- A task that timed out once gets a second chance with an instruction that makes a second timeout less likely; it uses at most two 15-minute turns for a timeout instead of three.
- Resuming relies on the timed-out run leaving its session stored; if it did not, the retry starts a fresh session in the same worktree.
- A failed task's worktree is kept until someone removes it by hand, so work committed in it is not lost.
