# 0174. The waiter tells a lost wake again; list_tasks shows what waits on the human

- Status: accepted
- Date: 2026-12-24
- Amends: [0118](0118-session-subscriptions-wake-hook.md), [0140](0140-waiter-log-and-safe-takeover.md), [0145](0145-rearm-waiter-on-session-start.md)

## Context

Desktop session a539427f… followed t_17de8460. Its waiter log shows `start Stop` at 04:18:42, `claim ok`, then `wake 3` at 04:24:35, and no later `start`. Ten seconds after the wake, `lead` asked the human question 3357f026 in `task:t_17de8460`. Nobody told the session; its transcript had no entry after 04:18:41, so the woken turn never ran (the session was closed, or the app dropped the `asyncRewake`: the evidence does not tell which).

A waiter exits 2 to wake its session, and only a later `Stop` or `SessionStart` hook starts the next one. The server marks notices told when it hands them over (0145 left this open), so a wake lost this way is never told again. The question itself was not lost: it is still untold (`told_json` `[]`) and the next waiter will tell it, but no waiter runs until the session comes back.

From another session of the same caller, `list_tasks` showed t_17de8460 as plain `working`, with nothing saying the human was asked.

## Decision

- On a wake, the waiter saves the notices it printed and the transcript's size in `data/notices/<session>.wake`.
- The next waiter reads that file and removes it. If the transcript since that size has no line holding the wake's first line (`agentbus notices for this session …`), the woken turn did not run: it logs `replay <n>`, polls once without waiting, and wakes at once with the saved notices followed by any new ones.
- A replay saves only its new notices, so each notice is told again at most once. Without a transcript path nothing is saved or replayed.
- Outside `list_tasks` adds `waits_on_human: ["question <id>", "approval <id>"]` to a task whose thread holds a pending question or approval.

## Consequences

- A session that comes back (resume, re-attach, or its next turn) hears what a lost wake carried, together with the question or approval still pending. While it stays closed or idle with no hook running, nothing can wake it: a hook's exit 2 is the only wake there is.
- This relies on Claude Code writing the rewake text into the transcript. Checked on 2026-12-24 in session c51bf8d5…: its delivered wakes are there with that first line, and two wakes of 2026-12-20 (05:56 and 06:12 UTC) are not, so this loss had happened before. If a later version stops writing it, every wake is told once more at the next start; the `replay` lines in the waiter log show it.
- No schema change.
- `list_subscriptions` through the Windows bridge still shows the shared subscriber with no session (0124, 0145); this does not change it.
