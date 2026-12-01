# E4. Tainted threads and the checklist

Status: done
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

- [x] Contract cases pass for the three asks and the unchanged deny.
- [x] Stack test: a webhook to planner, planner sends to coder → `ask`; approving delivers it on planner's retry.
- [x] Manual: README checklist items 2–6, notes in As built.

## ADRs to write

- [0039](../../decisions/0039-tainted-threads.md): tainted threads ask before Bash, edits and Claude hand-offs (README decision 9).

## Out of scope

Taint from web pages or files, un-tainting a thread, per-agent taint policies.

## As built

- **Tainted threads:** `store.threadTainted(thread)` (`src/store/threads.ts`) feeds `ThreadContext.tainted` (`threadContext`), and the gate asserts the fact `tainted/0`.
- **Rules (`rules/gate.pl`):** `decide/4` is now rule → `taint/6` → grant. `taint/6` turns an `allow` into `ask` by `tainted_thread/1` for a `risky/1` action when the actor is not the human. Risky means Bash, edit, or a send to a `route(To, claude_code)` agent. It is a step after `decide_rule/4`, not a clause before the guarded rules (see ADR 0039).
- **No system prompt change:** the E1 probe showed none was needed.
- **Tests:**
  - 8 taint contract cases in `test/gate.cases.ts`, with `CASE_AGENTS` (a Claude agent `builder`) passed as `agents()` in `test/gate.test.ts`.
  - Stack test: a webhook to planner; planner's send to coder asks by `tainted_thread/1`; approving through the API lets planner's retry through as `approved/0`.
  - Store and facts tests for `tainted`.

### Manual checklist (2026-12-01, `pnpm cli serve` on a scratch DB, temporary `config/events.json` with webhook `ci` → coder and schedule `tick` every 1m → planner)

OpenRouter's free daily limit was used up and no Ollama was running, so native turns failed with 429. The checks used the Claude agents, and the schedule's firing is checked rather than planner's turn.

- **2 (ping-pong):**
  - Ran with `max_hops` lowered to 2 in `rules/limits.pl` while serving, to keep it to three Claude turns.
  - coder → researcher "1", then researcher → coder "2", then coder's next send was `denied by hop_limit`, and the queue went idle. No `maxTurns` was involved.
  - The limit was restored afterwards.
- **3 (rules error):**
  - With a syntax error appended to `rules/gate.pl`, a human message to researcher and a schedule message stayed `queued` with `attempts: 0`. The serve output printed `rules_error … Syntax error` once.
  - After restoring the file, researcher answered.
- **4 (webhook):**
  - A wrong secret, a missing secret and an unknown source each got 401.
  - The right secret got 202, and `log` showed `source:ci → coder`.
  - Coder read the body as untrusted data and, on the event alone, declined to run the command it asked for. The framing works.
- **5 (schedule):**
  - It fired at 14:15:09, 14:16:09, 14:17:09 and so on, one minute after first sight, once per minute.
  - Restarting `serve` at once added no firing.
  - Stopped from 14:20:31 for 2.5 minutes, the restart fired once (14:23:02), not once per missed slot.
- **6 (approval in a tainted thread):**
  - In the webhook's thread the human asked coder to run `git status`. `log` showed `? Bash needs approval by tainted_thread`; `GET /api/approvals` listed it, and `/api/agents` showed coder `waiting` with `pending: 1`.
  - Approving gave `human → coder "Approved: Bash git status (request …). Retry it now."`, then `✓ Bash "git status"` audited as `approved/0`.
  - A second command (`git diff --stat`) asked again. Rejecting with a reason gave coder the rejection, and it did not retry.
  - Approve and reject went through `POST /api/approvals/:id`, the call the page buttons make. The page itself was not clicked, because no browser is available here.
