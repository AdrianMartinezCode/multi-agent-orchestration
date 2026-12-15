# 0145. The notice waiter also starts on SessionStart

- Status: accepted
- Date: 2026-12-15
- Amends: [0118](0118-session-subscriptions-wake-hook.md), [0140](0140-waiter-log-and-safe-takeover.md)

## Context

A desktop Code-tab session (ee31d167…) created t_ce3da42a and t_567a5a62 at 10:49Z. They completed at 11:17:25Z and 11:17:58Z, and the session was not woken. Its waiter log (`data/notices/ee31d167….log`) shows what happened:

- 10:49:29 `claim ok`: the Stop hook moved both tasks onto the session subscriber (ADR 0124), as for the ~20 earlier wakes that day.
- 11:02:25 `wake 9`: the waiter delivered nine notices and exited 2 to wake the session.
- No waiter `start` until 11:21:13, when the user's next turn ended. That waiter found 51 pending notices (the cursor had stayed at 11:02), including both completions, delivered them, and dropped the two finished subscriptions.

The desktop app restarted or re-attached the session between those times. The woken turn at 11:02 ended without a `Stop`, so for 19 minutes nothing waited for the session, and the completions arrived late, in a batch of 51, after the user had asked. The subscriptions were never lost or re-keyed: the session subscriber kept its id. `list_subscriptions` showed `external:desktop` because that call went through the Windows app's bridge, which sends no session id (ADR 0124); it showed the shared subscriber, not the session's.

[0140](0140-waiter-log-and-safe-takeover.md) had considered re-arming on `SessionStart` and dropped it until `asyncRewake` there could be checked.

## Decision

- `external hook <name>` prints the same waiter command under `SessionStart` as under `Stop`, with no matcher, so startup, resume, clear and compact all start a waiter. A session that follows nothing exits at once, as after a `Stop`.
- The waiter needs no change: it reads `session_id` and `transcript_path` from any hook's stdin, logs the event name on `start`, and the take-over of 0140 leaves one waiter per session when the `Stop` waiter follows.

## Consequences

- A session restarted or re-attached gets a waiter when it comes back, not when its next turn ends.
- This relies on Claude Code honouring `asyncRewake` on `SessionStart`, which was still not verified against its documentation. If it does not, a `SessionStart` waiter's exit 2 would not wake the session and its notices would be marked told unseen; the `start SessionStart` and `wake` lines in the waiter log show whether it fires. Installed hooks need the new entry merged in (print it again).
- Not fixed here: notices are marked told when the waiter hands them over, so a wake lost to a restart (as the nine at 11:02 may have been) is not told again.
