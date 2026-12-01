# 0008. Claude Code runs headless per message with a PreToolUse hook calling /gate

- Status: accepted
- Date: 2026-12-01

## Context

Heavy development work should go to the real Claude Code CLI on the user's subscription. Driving an interactive terminal by typing into it is fragile: no clear start, end or result per message.

## Decision

`ClaudeCodeRunner` (iteration 3) runs one headless turn per delivered message:

```
claude -p --resume <session-id> --output-format stream-json
```

in the agent's git worktree. The session id is stored so the agent continues across restarts. The stream becomes the live transcript and reply messages.

A `PreToolUse` hook calls `POST /gate` and blocks the tool call on deny (or until a human answers an `ask`). Claude Code's `settings.json` permissions remain a second layer. Other hooks emit lifecycle events; `SessionStart`/`PreCompact` re-inject thread summary and memory. Interactive attach (`claude --resume` in a terminal) stays optional.

## Consequences

- Each delivery has a clear start, end and result; fits the queue and leases.
- Claude Code obeys the same rules as native agents.
- Depends on CLI flags and hook behaviour: verify against current Claude Code docs before implementing.
- Must stay personal, low-volume use within the subscription's terms; can switch to an API key without other changes.
