---
name: stuck-task-triage
description: How to tell a stuck task from a slow or waiting one (events, timeouts, the watchdog, slots, subtasks), what to check before proposing a cancel, and what to tell the human. Use after the `server-health` check of stuck tasks lists a candidate, or when someone says a task is stuck or will not stop.
---
# Stuck-task triage

The check of stuck tasks lists candidates. It and the documents named below are in the shape `server-health` (`workflow`, `get`). This is how to decide which are really stuck. A cancel stops work and costs what was spent, so be sure first.

## 1. Read the task

`get_task` gives the state, error, cost, subtasks and the last 10 events, each with `seq`, `type`, `at` (ISO time) and `data`. Work out its age and the age of its last event from `at`. The events that matter:

- `tool.called`: the agent made a tool call. The best sign of life you can see.
- `run.timeout` (`count`, `resumed`): a turn hit the 15-minute timer (ADR 0116).
- `run.stalled` (`resumed`): the watchdog found no progress (ADR 0117).
- `task.state`: the last change of state.

The watchdog sees model calls and tool results that you cannot (they are not events). A turn in one long model call writes no events, so a gap does not prove a stall.

## 2. Which case is it

| What you see | It is | Do |
| --- | --- | --- |
| `input-required` | waiting on its caller, not stuck | name who must answer (`requested_by`); pending approvals and questions are not visible to you (document `check-pending-human`) |
| `submitted`, and the same agent has `max_concurrent_tasks` tasks `working` | queued fairly, slow not stuck | look at the holders: they are the problem or they are working |
| `working`, open subtasks | waiting for its children | judge the children, not the parent |
| `working`, parent already final | orphan, stuck | cancel proposal (ADR 0090 cancels children with a parent, so this should not exist: say so) |
| `working`, last event under 15 min old | running | leave it |
| `working`, last event 15 to 20 min old | probably one long turn | check again later; the turn timer fires at 15 min |
| `working`, no event for over 20 min, no `run.timeout` or `run.stalled` yet | stuck, and the watchdog should act within about 5 more minutes (`--stall-minutes`, default 20; 0 = off) | check again once; if nothing changed, it is stuck, or the watchdog is off |
| `run.timeout` once, `resumed: true`, new events since | resumed once, running | leave it |
| `run.timeout` or `run.stalled` with `resumed: true` and no events after it for 20 min | the resumed message was never claimed or is silent | stuck; the watchdog fails it next |
| `failed`, error `timed out twice: …` or `stalled: …` | already ended by the system | nothing to cancel; its worktree is kept on purpose (`pnpm cli worktrees`); report the error and the last events |

A task has one resume in all, shared between timeouts and stalls. A second one fails it. So a task that already used its resume and is silent is the one that will not recover.

A blocked slot is the usual cause of a task that looks stuck. Find which task holds it: `list_tasks` with `all: true`, same agent, state `working`, oldest first.

## 3. Before you propose a cancel

1. Read its subtasks. A cancel stops every open task below it, with the error `canceled with task <id>`: name them all, and say which of them are making progress.
2. Read its cost and last events: say what is lost (money spent, commits in its worktree).
3. If it has a `run.timeout` or `run.stalled` event, or commits, its worktree stays after a cancel or a failure. Say so; nothing is deleted.
4. Cancel the smallest task that frees the slot: the stuck subtask, not the parent, unless the parent's work is no longer wanted.
5. Name what the human will lose by waiting instead, if the watchdog is about to act: sometimes the answer is "wait 5 minutes".

## 4. What to tell the human

For each candidate: task id, agent, state, age, last event and its age, and one of: *stuck (why)*, *slow or queued (waiting for what)*, *waiting on <who>*, *already ended by the system (error)*. Then the cancel you propose, per the document `confirm-before-acting`, with the tasks it stops. If the cause looks like a bug (a resumed message never claimed, a watchdog that did not fire, an orphan with a final parent), hand it to `debugger` with the task ids, event `seq`s and times (document `hand-off`); a cancel clears the symptom, not the cause.

Written from this repo's ADRs 0090, 0116 and 0117; no outside source.
