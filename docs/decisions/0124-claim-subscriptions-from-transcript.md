# 0124. The Stop hook claims a session's subscriptions from its own transcript

- Status: accepted
- Date: 2026-12-10
- Amends: [0118](0118-session-subscriptions-wake-hook.md)

## Context

[0118](0118-session-subscriptions-wake-hook.md) made each Claude session its own subscriber through the `x-agentbus-session` header the stdio bridge sends. In the desktop app it did not work: a Code-tab session that handed `team:dev` a task (t_7b6f33f6) was not woken when the lead asked for approval. The task's subscription sat on the shared subscriber `external:desktop` with no session.

The cause, from the processes and their sockets: the Windows app's own `agentbus` entry in `claude_desktop_config.json` (started through `wsl.exe`, so with no `CLAUDE_CODE_SESSION_ID`) has the same name as the user-level stdio server. In Code-tab sessions, agentbus tool calls are served by the Windows app's copy, while the session's own bridge, which knows the session, only supplies the instructions. Every call reaches the server without a session. The Stop hook waits under the real session id and finds nothing to follow.

## Decision

- **The hook reads what the session did from its own transcript.** Claude Code gives the hook `transcript_path` along with `session_id`. Before it waits, `wait-notices` reads the transcript from where it last stopped (`data/notices/<session>.offset`) and collects the agentbus calls that succeeded: `create_task` (the returned `task_id`), `subscribe` (target and level) and `unsubscribe`. Only `assistant` and `user` entries count; request blobs repeat the same blocks.
- **Later, the same hook also sends the human's own messages** to `POST /external/reactions` (2 s, failures ignored), keeping the task ids it saw and the time of the last message in `data/notices/<session>.reactions.json` ([ADR 0172](0172-ratings-from-reactions.md)).
- **`POST /external/subscriptions`** `{ session, subscribe: [{ target, level? }], unsubscribe: [target] }` (Bearer token) moves them onto the session. Each target is checked as `subscribe` checks it (only the caller's own task trees). A task that already ended is skipped. The same target is removed from the shared subscriber, so its notices are not told twice. A new session subscriber starts at the shared subscriber's cursor, so a question asked between the call and the turn's end is not lost.
- **The offset moves only after the server accepted the claim**; a failure is retried at the next Stop.
- The header of [0118](0118-session-subscriptions-wake-hook.md) stays: when the session's own bridge serves the call (terminal Claude Code, or the desktop app without the Windows entry), the subscription is right from the start and the claim does nothing new.

## Consequences

- A session is woken for the tasks it created whichever bridge carried the call, as long as the hook runs, which only happens in Claude Code (terminal or Code tab). Claude Desktop chat and Cowork have no hooks and are not woken.
- Calls are claimed when the turn ends, not when they are made. A notice told on the shared subscriber in between (through any session's tool result) is not told again on the session.
- The hook reads the session's transcript each Stop, from where it last stopped.
