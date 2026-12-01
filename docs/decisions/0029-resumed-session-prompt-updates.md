# 0029. A resumed Claude session gets changed instructions in the message

- Status: accepted
- Date: 2026-12-01
- Supersedes: "every run passes `--append-system-prompt`" and "edits apply on the next turn" in [0026](0026-claude-system-prompt-flag.md)

## Context

ADR 0026 passes the agent's prompt with `--append-system-prompt` on every run so that `agent.md`, memory and `can_message` edits apply on the next turn. Manual testing in E4 showed that they do not once a session is resumed: coder, resumed after `researcher` was added to its `can_message`, still said researcher was not on its list.

A probe with the real CLI (2.1.333, haiku) confirmed it. A session started with "The codeword is APPLE.", resumed with `--append-system-prompt "The codeword is CHERRY."`, quoted only APPLE. The transcript stores a `prompt_snapshot` of the first run's system prompt, and `--resume` reuses it. The new flag never reaches the model. Settings, hooks and MCP servers are still read from the flags on each run (ADR 0025).

## Decision

- A new session gets the prompt with `--append-system-prompt`, as before. A resumed run does not pass the flag, because it would be ignored.
- The `sessions` table gains `prompt_hash`, the sha256 of the system prompt the session knows (schema v3; a v2 database gets the column on open, with existing rows set to `NULL`).
- On each turn the runner builds the current system prompt and compares its hash with the stored one. If they differ, the stdin message is the current prompt first, between `[runtime]` markers that say it replaces the earlier instructions, then `[from <sender>] <body>`. A `NULL` hash counts as different.
- The runner saves the new hash when the run's `system/init` event arrives, as it already does for the session id.
- The workspace section also says that a reply to a sent message arrives later, as a new turn, so Claude ends its turn instead of waiting for it.

## Consequences

- Prompt, memory and `can_message` edits reach a Claude agent on its next turn again, at the cost of one extra copy of the prompt in the transcript each time they change.
- The original instructions stay in the system prompt. The update tells Claude they are replaced, but a model may still lean on the old text; starting a new thread gives a clean session.
- If the probe's behaviour changes in a later CLI version (the flag applies on resume), the update message is redundant but harmless.
