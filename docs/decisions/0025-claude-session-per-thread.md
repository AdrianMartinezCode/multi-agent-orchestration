# 0025. One Claude Code session per agent and thread

- Status: accepted; amended by [0029](0029-resumed-session-prompt-updates.md) (sessions store a prompt hash)
- Date: 2026-12-01

## Context

ADR 0008 says the session id is stored so a Claude agent continues across turns. Native agents rebuild context from the thread's messages each turn; Claude Code keeps its own transcript, continued with `--resume <id>`. The docs say transcripts live under the cwd's project folder, `-p` sessions are hidden from the picker but resumable by id, and resume restores the conversation but not flags (so `--settings` and `--mcp-config` are passed every time). The E3 probe confirmed `--resume` keeps the same `session_id` and the conversation (2.1.333).

## Decision

- A `sessions` table (schema version 2) maps `(agent, thread)` to Claude's `session_id`.
- The first turn in a thread runs without `--resume`; the runner saves `session_id` from the `system/init` event. Later turns in that thread pass `--resume <id>`.
- Sessions are per thread, not per agent: separate tasks do not share a conversation, and a follow-up in the same thread sees what came before.
- If resume fails because the transcript is gone (`result` error "No conversation found with session ID"), the runner clears the saved id and releases the message; the retry starts a new session.

## Consequences

- Claude remembers earlier work in a thread without us replaying messages into its prompt.
- Moving or deleting `~/.claude/projects` loses the conversation but not the work; the next turn starts fresh.
- A replayed turn resumes the session that already contains the failed attempt. Claude sees its own earlier try; acceptable, and often useful.
