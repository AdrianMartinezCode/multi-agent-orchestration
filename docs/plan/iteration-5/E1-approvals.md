# E1. Approvals

Status: planned
Depends on: E0
Read first: [README decisions 5–6 and "Things to verify"](README.md), ADR [0021](../../decisions/0021-gate-hook-turn-tokens.md), [0023](../../decisions/0023-agentbus-mcp-endpoint.md), [0032](../../decisions/0032-prolog-facts.md), `src/act.ts`, `src/server/gate-route.ts`

## Goal

A rule that returns `ask` pauses the action until the human decides, for native and Claude agents alike, without blocking the dispatcher.

## Scope

- Probe first (README "Things to verify"), with a temporary rule that asks for one Bash command.
- Store (schema version 4): `approvals(id, agent, thread, message_id, action, args_json, key, status, reason, created_at, decided_at)`, `status` one of `pending | approved | rejected | used`.
  - `requestApproval(...)`: returns the pending row with the same `(agent, key)` if there is one, otherwise inserts.
  - `decideApproval(id, approve, reason?)`, `pendingApprovals()`, `grantFor(agent, key)`, `useGrant(id)`.
- Key: `sha256(JSON.stringify([agent, actionTerm(input)]))`, computed in `src/prolog/facts.ts` next to `actionTerm`.
- Gate: when an `approved` grant exists for the key, assert the fact `granted`; `rules/gate.pl` wraps the ordered clauses so that an `ask` with `granted` becomes `allow` with rule `approved/0`. The caller marks the grant `used` when the decision is `approved/0`.
- Callers on `ask` (`runTool` for native and agentbus, `gateHook` for Claude tools):
  - record the request, audit the decision as `ask`, emit `approval_requested`;
  - reply to the agent: `needs approval (request <id>); end your turn, you will get a message when it is decided`.
  - `ASK_REASON` from ADR 0021 goes away.
- Deciding (one function used by the API and the CLI): set the status, emit `approval_decided`, and enqueue a message in the approval's thread to the agent, from `human`, `kind: "reply"`, `replyTo` the original message, `hops` of the original message:
  - approved: "Approved: <action summary>. Retry it now."
  - rejected: "Rejected: <action summary>[: reason]. Do not retry it."
- API: `GET /api/approvals` (pending), `POST /api/approvals/:id` with `{ "approve": boolean, "reason"?: string }`.
- CLI: `approvals` (list pending), `approve <id>`, `reject <id> [--reason <text>]`.
- `log` shows `? Bash needs approval (a1b2)` lines and the decision.

## Acceptance

- [ ] A fake native agent whose send asks: a pending approval appears; approving enqueues the wake-up message; the retried send is `allowed by approved`; a third identical send asks again (the grant is used up).
- [ ] The same through `/gate` with a fake `claude` script.
- [ ] Rejecting enqueues the rejection message and leaves no grant.
- [ ] Two identical asks before a decision give one pending approval.
- [ ] A grant never turns a `deny` into `allow`.

## ADRs to write

- Approvals as one-shot grants plus a wake-up message; the grant key from the normalised action (README decisions 5–6; supersedes the `ask` handling in ADR 0021).

## Out of scope

The page (E2), which rules ask (E4; tests use a test-only rule), approval expiry, approving several at once.
