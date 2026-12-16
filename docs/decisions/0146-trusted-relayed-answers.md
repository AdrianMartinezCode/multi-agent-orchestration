# 0146. The human can trust one outside session's relayed answers

- Status: proposed
- Date: 2026-12-16
- Refines: [0144](0144-relayed-answers-human-confirms.md) and, for the last Decision bullet, [0065](0065-tasks-on-the-queue.md)

## Context

With [0144](0144-relayed-answers-human-confirms.md) the human clicks Confirm on the page for every answer their own outside session relays. For a session they use as their own hands (their desktop app, for one), that click is a second review of words they have just said to it.

## Decision

- **An opt-in trust, per caller id.** The human runs one command, once:
  - `pnpm cli external trust-answers desktop` (for `external:desktop`),
  - `pnpm cli external untrust-answers desktop` to revoke it.

  It is the column `externals.trust_answers` (default 0, added on open like `can_approve` in [0093](0093-outside-approvals-and-cancel-dismissal.md)), on that caller's row. It is **per caller id with no wildcard and no "all callers" form**: names match `^[a-z0-9][a-z0-9-]{0,31}$`, so `*` can never be one. `external remove` then `add` clears it. Off by default.
- **Only the CLI sets it.** No route, MCP tool or agent tool calls `setTrustAnswers`, and there is no toggle on the page. It is read on every relay, so revoking takes effect at once.
- **Applied at once.** When a trusted caller calls `answer_question`, the proposal is stored as in 0144 (scope check, stale-task check and bad-option check unchanged) and is then confirmed in code with `confirmProposal`, which re-checks that the question is pending and the task live. The tool returns `status: "answered"`. For anyone else it returns `status: "proposed"` as before.
- **The record.** The proposal stays on the question row. `answered_by` is `relayed` (a human click still gives `human`; the caller's name stays in `proposed_by`). The agent's message ends `(relayed by external:desktop, trusted by the human setting)`; after a click on the page it still ends `(relayed by external:desktop, confirmed by the human)`.
- **Every 0144 guarantee holds**: the scope is the caller's own task trees, a bad option fails at once, the gate hard-denies `answer_question` to every agent (`human_answers_only/1`), `pnpm cli answer` and the page's confirm are unchanged, and it is still not MCP elicitation.
- **A reply to a working task is queued** (separate commit, so it can be dropped). `reply_task` no longer refuses a `working` task: it appends the `message` event and enqueues the message, which the agent gets when its current turn ends (a turn starts at once when none is running, for example when the task waits on subtasks). It **still refuses a task that waits on a human question or approval**, with the 0144 text, because a reply cannot stand in for the human's answer. A task that is final still gets "not waiting for input".

## Consequences

- For a trusted session, whatever it sends counts as the human's answer. That is the grant: keep it for a session you act through.
- The limits are that it is per caller id, only the CLI sets it, the proposal and `answered_by: relayed` stay as the record, and the scope check keeps it to the caller's own task trees.
- Without the setting nothing changes (apart from replies to a working task).
- A reply sent by mistake to a busy task now reaches it, instead of an error.
- A reply that is still queued when the task's turn ends it with `update_task completed` is **cancelled, not run**: the task is over, so an extra paid turn on it would never be reported. Only queued or claimed messages **addressed to the task's own agent** are cancelled; messages the completing turn sends to others, and the thread's questions and approvals, are left alone. The notice to an agent caller says how many queued messages were not delivered (only those cancelled); an outside caller reads only the result, so it should check that the result covers its reply. A task that settles by itself waits for the queued reply instead (the thread is not idle).
- The hint in `reply_task`'s error now says the confirm is needed "unless they trust this session's relays".
