# E4. Tainted threads and the checklist

Status: planned
Depends on: E1, E3
Read first: [README decision 9 and the checklist](README.md), architecture [§ Logic programming](../../architecture.md#logic-programming) (injection guards), ADR [0030](../../decisions/0030-web-opt-in.md), [0034](../../decisions/0034-rules-folder-reload-one-gate.md)

## Goal

Work started by an outside event cannot run commands, edit files or hand off to Claude without the human's approval, and the whole iteration is checked by hand.

## Scope

- `GateInput.thread.tainted`: true when any message in the thread is from `source:*` (store query); fact `tainted` for the decision.
- `rules/gate.pl`: `tainted_thread/1`, placed before the rules it guards. With `tainted`, an action that the later clauses would allow becomes `ask`:
  - a Claude Bash command (`bash_allowed/2` would allow it);
  - a Claude edit (`edit_in_workspace/2` would allow it);
  - a `send` to an agent with `route(To, claude_code)` (`can_message/2` would allow it).
  - Denials stay denials; read-only tools, `remember` and agentbus pass-through are unaffected.
- Contract cases for each of the three asks and for a tainted deny staying a deny.
- System prompt line for Claude agents about approvals, if the E1 probe showed it is needed.
- Manual checklist items 2–6 with `pnpm cli serve`, notes in As built.
- Iteration close: iteration README status, CLAUDE.md status, architecture row 5.

## Acceptance

- [ ] Contract cases pass for the three asks and the unchanged deny.
- [ ] Stack test: a webhook to planner, planner sends to coder → `ask`; approving delivers it on planner's retry.
- [ ] Manual: README checklist items 2–6, notes in As built.

## ADRs to write

- Tainted threads ask before Bash, edits and Claude hand-offs (README decision 9).

## Out of scope

Taint from web pages or files, un-tainting a thread, per-agent taint policies.
