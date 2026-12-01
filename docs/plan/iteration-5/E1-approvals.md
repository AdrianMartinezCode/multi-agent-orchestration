# E1. Approvals

Status: done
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

- [x] A fake native agent whose send asks: a pending approval appears; approving enqueues the wake-up message; the retried send is `allowed by approved`; a third identical send asks again (the grant is used up).
- [x] The same through `/gate` with a fake `claude` script.
- [x] Rejecting enqueues the rejection message and leaves no grant.
- [x] Two identical asks before a decision give one pending approval.
- [x] A grant never turns a `deny` into `allow`.

## ADRs to write

- [0037](../../decisions/0037-approvals-grants.md): approvals as one-shot grants plus a wake-up message; the grant key from the action list (README decisions 5–6; supersedes the `ask` handling in ADR 0021).

## Out of scope

The page (E2), which rules ask (E4; tests use a test-only rule), approval expiry, approving several at once.

## As built

- **Probe** (real CLI, researcher on sonnet, a temporary rule asking for `git status`, with the hook reason in the planned wording):
  1. Claude ended its turn at once and reported that the command was held. It tried nothing else.
  2. After "Approved: Bash `git status` (request …). Retry it now." in the same thread, it ran exactly `git status`.

  No system prompt line was needed.
- **Store:** `store.approvals` (`src/store/approvals.ts`, schema version 4) with `request` (reuses a pending one), `decide`, `get`, `pending`, `grantFor`, `use`. The table has a `rule` column too, for the page in E2. Ids are 8 hex characters.
- **Key:** `actionKey(input)` in `src/prolog/facts.ts`, a sha256 of `[agent, actionTerm(input)]`. The raw Bash command stays in the key (whitespace can change what runs), so the plan's "squashed command" is stricter as built: a retry with different spacing asks again.
- **Gate:** `createPrologGate({ rules, agents, granted })`, with `granted(agent, key)` coming from the store in `startStack`. It asserts `granted/0`. In `rules/gate.pl` the ordered clauses are now `decide_rule/4`, and `decide/4` wraps them to turn `ask` + `granted` into `allow` by `approved/0`.
- **Callers:** `settle()` in `src/approvals.ts` is used by `runTool` (via `ActContext.approvals`) and `gateHook`. It uses the grant on `approved/0`, falling back to `ask` if the grant is already spent, and records the request on `ask`. `ASK_REASON` is gone.
- **Deciding:** `decideApproval()` writes the decision and the wake-up message in one transaction. It is used by `src/server/approvals-route.ts` (`GET /api/approvals`, `POST /api/approvals/:id` with 400/404/409) and by the CLI (`approvals`, `approve <id>`, `reject <id> [--reason]`).
- **Events:** `approval_requested` (new requests only) and `approval_decided`.
- **Display:** `log` and the page mark asks with `?`. The request id is shown in the agent's reply, in the wake-up message and in `pnpm cli approvals`, not on the audit line.
- **Tests:** `test/approvals.test.ts`:
  - native: ask → approve → retried send `allowed by approved` → the same send asks again;
  - `/gate`: one pending request per action, an approved retry with a different `description` passes once, reject with reason, 404/409/400, a grant never overrides a deny.

  Also store tests for approvals and a CLI test. `test/prolog.ts` has `rulesWithFirst(clause)` for a rules copy with an extra first clause; the harness takes `rulesDir` and always passes `granted` from its store.
