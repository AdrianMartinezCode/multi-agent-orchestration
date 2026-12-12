# 0140. The wake waiter logs why it ends, survives hiccups and signals only waiters

- Status: accepted
- Date: 2026-12-12
- Amends: [0118](0118-session-subscriptions-wake-hook.md)

## Context

Two outside sessions that followed tasks missed wakes because no waiter was running.

- At 06:04 the waiter the 06:01:44 Stop had started woke the session and exited, as [0118](0118-session-subscriptions-wake-hook.md) designed. The woken turn was interrupted, so no Stop hook ran and nothing waited from 06:04 to 06:17.
- From 06:19 to 06:29 a Stop hook ran `wait-notices` at 06:19:15, the second waiter in 14 s. No waiter polled between 06:27:32 and 06:29:35, so that waiter ended quietly. The bridge did not drop a wake (the notice came back). Why it ended is not known: the waiter kept no log.

The waiter had silent exits: any non-ok response returned 0, including a 5xx during a server restart; `res.json()` ran outside the `try`, so a bad body crashed it; `subscribed: false` returned 0; SIGTERM came from the next waiter's take-over or from Claude Code. Its pid files could also be stale (`3463d8ba….pid` held the dead 467235), and the take-over sent SIGTERM to any live pid it read, so after pid reuse it would have killed an unrelated process.

## Decision

Added to [0118](0118-session-subscriptions-wake-hook.md), which stays as written:

- **A log per session**, `data/notices/<session>.log`, appended by `src/cli/notices-log.ts`: one `time pid event detail` line each for `start <hook_event_name>`, `claim ok|fail`, `retry <http status|error>` (the first retry of each distinct reason, so a permanent 403 or 404 shows), `wake <n>` and `end <reason>`. Reasons: `unsubscribed`, `http <status>`, `sigterm`, `deadline`, `error <message>`. Past 64 KB the file is renamed to `.log.1` (one generation) and a new one starts. The log never throws.
- **A waiter survives what it can.** A fetch error, any non-ok status other than 400 and 401, and a body that is not JSON all retry after `retryMs` (10 s). Only 400 and 401 (refused token, bad session) end it, each with its logged reason; `subscribed: false` still ends it, logged.
- **A take-over signals only waiters.** `isWaiter(pid)` reads `/proc/<pid>/cmdline` and wants `wait-notices` in it. The session id is not on the command line (the hook passes it on stdin), so the session's own pid file is what ties a pid to the session. The new waiter sends SIGTERM to the old pid of its own session only when it is a waiter, and at start removes every `data/notices/*.pid` whose process is dead or not a waiter; the pid files of other sessions' live waiters stay. Where `/proc` cannot be read nobody is signalled.
- `hookEntry` and the hook timeout move to `src/cli/notices-hook.ts`, and the pid file code to `src/cli/notices-pids.ts`, to keep `notices-command.ts` small.

Not done:

- **Re-arming on `SessionStart`** (registering the same command under `SessionStart`, so a session whose woken turn was interrupted gets a waiter again when it resumes) is dropped for now. It needs `asyncRewake` to work on `SessionStart`, and this could not be checked against the Claude Code hooks documentation while building (the docs could not be fetched). The Stop hook entry is unchanged, so installed hooks need no change.
- A server-side fallback for calls without a session id, and the idle gap after an interrupted woken turn (case 1), are not fixed; a session left idle after an interrupted wake stays unwoken until its next Stop.

## Consequences

- When a session stops being woken, `data/notices/<session>.log` says when its last waiter started, woke or ended, and why. Case 2's cause will show there the next time.
- A server restart no longer ends waiters; a refused token or an unfollowed session still does.
- A stale or reused pid can no longer make a waiter kill another process. On a system without `/proc/<pid>/cmdline` the old waiter is simply not stopped, and two waiters can overlap until the older one ends.
