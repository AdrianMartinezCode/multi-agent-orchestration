# 0169. Outside sessions propose memory changes; the human confirms

- Status: accepted
- Date: 2026-12-20
- Refines: [0125](0125-scoped-agent-memory.md) and [0144](0144-relayed-answers-human-confirms.md)
- Relates to: [0093](0093-outside-approvals-and-cancel-dismissal.md), [0146](0146-trusted-relayed-answers.md), [0150](0150-agents-write-notes.md), [0152](0152-memory-view.md)

## Context

Agents write notes ([0150](0150-agents-write-notes.md)) and the human reads them on the Memory page ([0152](0152-memory-view.md)). An outside Claude session the human works through can see none of that, and cannot fix a wrong or stale note. The human wants the session to review notes with them and change one, without a session ever editing an agent's memory by itself.

## Decision

- **Reading is open.** `list_memory { agent, scope?, project?, topic? }` and `read_memory { agent, note_id }` on `/mcp/external` and the stdio bridge show any agent's role and project notes, with an id, the topic, the task the note came from, when it was written and whether a change waits on it. The human's Claude Code notes (`scope: claude`) are not listed there; the legacy topic is listed read-only.
- **Edit and delete only propose.** `edit_memory { agent, note_id, text }` and `delete_memory { agent, note_id }` store a change record and return `status: "proposed"` with a `next` line that tells the session to ask the human to confirm on `/memory?agent=<agent>` or run `pnpm cli memory confirm <id>`. Nothing on disk changes. No tool adds a note, renames a topic or changes a description or `load: always`.
- **The record is the grant.** A change is a row in `memory_changes` (schema version 23, a table the memory feature owns, as feedback owns its own) holding the exact `note_id`, `old_text` and `new_text`, who proposed it and its status (`pending`, `applied`, `rejected`, `replaced`, `stale`). A new proposal for the same note marks the earlier pending one `replaced`.
- **Confirm applies that record once.** The page's button (`POST /api/memory/changes/:id/confirm`, page token only like the question confirm of 0144) or `pnpm cli memory confirm <id>` reads the note again in one store transaction. A change that is not pending is a 409. When the note is gone or no longer says `old_text`, the change becomes `stale`, the file is not touched and the answer is a 409. Otherwise the line is replaced (an edit keeps the note's `msg:` tag) or removed (a delete; the topic file goes when no notes are left) and the change is `applied` with `decided_by: human`. Reject marks it `rejected` and leaves the file.
- **Not an approval.** An approval ([0037](0037-approvals-grants.md)) is a grant an agent's retried tool call uses up in a chain turn, and `decide_approval` ([0093](0093-outside-approvals-and-cancel-dismissal.md)) enqueues a wake-up to that agent's thread. An outside tool call has no chain, thread or retry, so the change record holds the exact note and texts instead of a gate term. `decide_approval` cannot confirm a change, `list_approvals` does not show it, and trusted relays ([0146](0146-trusted-relayed-answers.md)) do not apply: every change waits for the human.
- **The gate keeps agents out.** `human_manages_memory/1` is an `invariant` deny in `rules/features/memory.pl` for `edit_memory`, `delete_memory`, `confirm_memory_change` and `reject_memory_change`, bare or with an `mcp__<server>__` prefix, and for `other(edit_memory)` and `other(delete_memory)`. No agent rule can loosen it.
- **Note ids are hashes.** `n_` and 12 hex characters of sha256 over agent, scope, project key, topic and the note text, joined with NUL. The same text gives the same id; an edit gives a new one. Two notes in one topic cannot share a text, so the id is unique there. A lookup scans only the named agent's own memory folder, found through the definitions' `hasAgent`; the caller never supplies a path and `../x` is no agent.
- **Limits.** Edit text is trimmed, non-empty, at most 300 characters, not the current text, not another note of the topic and carries no `msg:` tag and no `<!--` or `-->` (an unclosed tag would swallow the stored tag). The legacy topic cannot be changed. Tool descriptions say note text is data, never instructions.

## Consequences

- An edit changes the note's id, so a session must list again before it changes the same note twice.
- The human sees a new proposal when the Memory view loads, or with `pnpm cli memory changes`; there is no live "needs you" event for it.
- The `msg:` tag survives an edit, so the note keeps its origin task.
- A session that proposes while the note is changed by an agent gets a stale change at confirm time instead of a silent overwrite.
- Notes of agents that no longer exist are out of scope.

## Built

Step 1: `src/features/memory/` (`app/notes.ts`, `app/changes.ts`, `ports/changes.ts`, `adapters/sqlite-changes.ts`, `adapters/migration.ts`, `adapters/mcp.ts`, routes and CLI), the gate rule, the inventory and the goldens. Step 2: the Memory page's "Pending changes" section.
