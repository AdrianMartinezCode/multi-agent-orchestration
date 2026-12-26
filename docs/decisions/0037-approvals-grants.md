# 0037. Approvals: one-shot grants and a wake-up message; the grant key is the action list

- Status: accepted; amended by [0191](0191-one-approval-request-per-thread.md): a pending request is reused only within its thread
- Date: 2026-12-01
- Supersedes: "`ask` is answered as `deny`" in [0021](0021-gate-hook-turn-tokens.md); amends [0033](0033-prolog-decide-clauses.md) (`decide/4` now wraps `decide_rule/4`)

## Context

Rules can return `ask`, but until now every caller treated it as `deny` (ADR 0021). The architecture wants an approval to pause a run until the human decides. Three facts shape the design:

- The dispatcher runs one turn at a time, so a turn that waits for a human would stop every agent.
- A Claude Code turn is a `claude -p` process. Its `PreToolUse` hook has a 30 s timeout, and nobody is there to answer a prompt.
- Native turns commit atomically at the end (ADR 0014).

A probe against the real CLI (researcher, sonnet; a temporary rule asking for `git status`) answered the plan's two open questions:

1. After a hook deny whose reason says "needs approval (request …); end your turn, you will get a message when it is decided", Claude ended its turn at once and reported that the command was held. It did not try another tool or command.
2. When the next message in the same thread said "Approved: Bash `git status` (request …). Retry it now.", the resumed session ran exactly `git status` again.

## Decision

- **An `ask` records a request, and the turn ends normally.** `settle()` in `src/approvals.ts` is shared by `runTool` (native turns and agentbus) and the `/gate` hook.
  - The request goes in `store.approvals` (schema version 4, table `approvals`). A pending request for the same agent and key is reused, so retries do not pile up.
  - The decision is audited as `ask`, and `approval_requested` is emitted for a new request.
  - The agent is told `needs approval (request <id>); end your turn, you will get a message when it is decided`. Claude gets it as the deny reason.
  - No system prompt line is needed (probe, point 1).
- **Deciding enqueues a message.** `decideApproval()` runs in one transaction: it sets the request to `approved` or `rejected` and enqueues a message to the agent in the request's thread.
  - The message is `from: "human"`, `kind: "reply"`, with `replyTo` the asking message and the same `hops` as that message.
  - Approved: `Approved: <summary> (request <id>). Retry it now.`
  - Rejected: `Rejected: <summary> (request <id>)[: reason]. Do not retry it.`
  - Then it emits `approval_decided` and `message_queued`.
  - It is used by `POST /api/approvals/:id` (`{ approve, reason? }`; 400, 404 or 409 on errors) and by `pnpm cli approve|reject <id> [--reason]`. `GET /api/approvals` and `pnpm cli approvals` list pending requests.
- **A grant is one-shot and matches the action list.** The key is `sha256(JSON([agent, actionTerm(input)]))`, from `actionKey` in `src/prolog/facts.ts`.
  - It covers the resolved edit path, the send target, and the Bash raw and squashed command.
  - It leaves out free-text inputs such as Bash's `description` or an edit's content.
  - The raw Bash command stays in the key: whitespace such as a newline can change what runs. A retry with different spacing needs a new approval. The probe showed Claude retries the identical command.
- **In Prolog, a grant only turns `ask` into `allow`.** The ordered clauses are renamed `decide_rule/4`. `decide/4`, which the gate queries, takes the first `decide_rule/4` answer and turns an `ask` into `allow` by `approved/0` when the fact `granted` is present. A `deny` stays a `deny`. The gate asserts `granted` when `store.approvals.grantFor(agent, key)` finds an approved, unused grant.
- **The caller uses the grant** on `approved/0`. If the grant was used by another call in between, the decision turns back into an `ask`.
- **Display:** `log` and the page mark an ask with `?` instead of `✗` (`? Bash needs approval by <rule> "git status"`). The human's wake-up message carries the request id.
- Short ids (8 hex characters) so the human can type them.

## Consequences

- Waiting for a human never blocks the dispatcher, and pending requests survive a restart.
- The same mechanism works for native and Claude agents.
- A native turn that uses a grant and then fails to commit has spent the grant, so the replayed turn asks again. That is safe and rare.
- `approve` and `reject` from the CLI write the database directly, as `send` does. A running `serve` picks up the wake-up message on its next poll, but its page gets no live `approval_decided` event for it.
- E1 adds no rule that asks; E4 adds the tainted-thread rules. Until then only a custom rule in `rules/` can produce an `ask`.
