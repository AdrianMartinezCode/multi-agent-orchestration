# Iteration 5 plan: limits, approvals, outside events

Status: done (2026-12-01). Manual checklist (2–6) run with `pnpm cli serve`; notes in [E4](E4-taint.md#as-built).

Scope comes from [architecture.md § Iterations 2 to 7](../../architecture.md#iterations-2-to-7), [§ Messaging](../../architecture.md#messaging) (safety rails) and [§ Logic programming](../../architecture.md#logic-programming) (injection guards). Test from the architecture: **a webhook wakes an agent; a ping-pong loop stops at the limit; an approval pauses a run.**

Today nothing stops two agents replying to each other forever except the `maxTurns` safety stop in `runUntilIdle` (ADR 0014). Rules may return `ask`, but every caller treats it as `deny` with "needs approval (approvals arrive in iteration 5)" (ADR 0021). Only the human and agents can start a thread. This iteration closes those three gaps, all through the Prolog gate from iteration 4.

## What changes from the architecture row

| Architecture item | This plan |
| --- | --- |
| Hop limit, per-thread turn limit | Built (E0), as Prolog rules over thread facts. |
| Approvals | Built (E1, E2), as one-shot grants and a wake-up message, not a paused process. |
| Outside events (webhook, schedule) | Built (E3): a local webhook endpoint and simple schedules. Email and file sources stay deferred. |
| Lease renewal | **Deferred** (decision 8): one process owns the queue and `recover()` re-queues claims on start, so a lease protects nothing yet. |
| (from § Logic programming) tainted threads | Built in a minimal form (E4), because it is the rule that makes approvals and events matter together. |

## Epics

| # | Epic | Owns | Depends on |
| --- | --- | --- | --- |
| E0 | [Thread facts and limits](E0-limits.md) | thread context in `GateInput`, `rules/limits.pl`, `hop_limit/1`, `turn_limit/1`, the turn check in the dispatcher, lease renewal deferred | none |
| E1 | [Approvals](E1-approvals.md) | approvals table, `ask` → request, grants and `approved/0`, wake-up message, API and CLI, native and Claude callers | E0 |
| E2 | [Approvals on the page](E2-page.md) | "needs you" panel, approve and reject buttons, `waiting` agent state | E1 |
| E3 | [Outside events](E3-events.md) | `config/events.json`, `POST /hooks/:name`, schedules, `source:<name>` senders | E0 |
| E4 | [Tainted threads and the checklist](E4-taint.md) | `tainted/0` fact, `tainted_thread/1` asks, manual checklist | E1, E3 |

```
E0 ── E1 ── E2
  \         
   E3 ──────── E4 (also needs E1)
```

E0–E2 (limits and approvals) are useful on their own; if this iteration is too big, E3 and E4 can move to a later iteration without changing the earlier epics. Iteration 6 is the React page (architecture row 6), so E2 stays a minimal panel in the current single-file page: iteration 6 rebuilds it in React.

## Iteration checklist

1. [x] `pnpm test` passes: every case in `test/gate.cases.ts` passes (new cases added for the new rules); two fake agents that reply to each other stop at the limit; a grant lets the same action through once.
2. [x] A ping-pong between two native agents stops: `log` shows `denied by hop_limit` or `denied by turn_limit`, and the queue goes idle with no `maxTurns` stop.
3. [x] A rules syntax error does not fail queued messages: they stay queued while `rules_error` lasts, and run after the fix.
4. [x] `curl -X POST /hooks/<name>` with the source's secret wakes the configured agent; `log` shows `source:<name> → <agent>`. A wrong secret is 401.
5. [x] A schedule fires on time, once; restarting `serve` does not fire it twice.
6. [x] In a thread started by a webhook, coder's allowed Bash command asks: the page shows it under "needs you"; approving wakes coder, which retries and gets `allowed by approved`; rejecting tells coder it was rejected.

| Checklist item | Proven by |
| --- | --- |
| 1 | E0, E1, E3, E4 tests |
| 2, 3 | E0 tests; manual in E4 |
| 4, 5 | E3 tests; manual in E4 |
| 6 | E1, E2, E4 tests; manual in E4 (real Claude Code) |

## Cross-cutting decisions made in this plan

Each needs an ADR in the epic that first implements it.

1. **Thread context is facts, computed in TypeScript.** `GateInput` gains `thread?: { id, hops, turns, tainted }`: the trigger's hops, the committed turns in the thread, and (E4) whether the thread holds an outside event. Callers fill it from the store; the rules decide. Same split as ADR 0032. (ADR in E0.)
2. **Limits live in `rules/limits.pl`.** `max_hops(N)` and `max_thread_turns(N)` are facts in the rules folder, so they reload like any rule and show in the same place as the rules that use them. Defaults: 10 hops, 30 turns per thread. (ADR in E0.)
3. **A turn is an action the gate checks.** Before running a claimed message, the dispatcher asks the gate about `[turn]` for the receiving agent (`turn_limit/1`). A denied turn fails the message with `denied by turn_limit` and is audited; allowed turn checks are not audited (the turn record shows them). `runUntilIdle` loses its default `maxTurns`. (ADR in E0; it supersedes the caps in ADR 0014.)
4. **`rules_error` pauses instead of failing.** If the turn check gives `rules_error/0`, the dispatcher puts the message back without using an attempt and idles until the rules load. A typo in `rules/` must not burn every queued message's attempts. (ADR in E0.)
5. **Approvals are one-shot grants plus a wake-up message, not a paused process.** An `ask` decision records a pending approval and the agent is told "needs approval (request `<id>`); end your turn, you will get a message when it is decided". The turn ends normally. Approving stores a grant and enqueues a message to the agent in the same thread; when the agent retries, the gate sees the grant and allows that action once (`approved/0`), and the grant is used up. Rejecting enqueues a "rejected" message. This works the same for native and Claude agents, survives restarts, and never blocks the single dispatcher while a human decides. (ADR in E1.)
6. **A grant matches the normalised action, not the raw input.** The key is the agent plus the action list from `actionTerm` (ADR 0032): the squashed Bash command, the resolved edit path, the send target. Raw tool inputs vary between retries (Bash has a free-text `description`), so matching them would never hit. The human sees the full raw input when deciding. Grants only turn an `ask` into `allow`; they never override a `deny`. (ADR in E1.)
7. **Outside events are messages from `source:<name>`.** `config/events.json` names each webhook source (receiving agent, env var holding its secret) and each schedule (agent, body, `every` of `Nm`/`Nh`/`Nd`, optional daily `at`). Webhooks: `POST /hooks/:name` on the same local server with `Authorization: Bearer <secret>`; the body (capped at 64 KB) becomes the message body. Schedules: checked by the run loop, last firing stored so a restart does not fire twice; a schedule missed while stopped fires once on start. Each event starts a new thread with `kind: "event"`. The receiving agent sees the body framed as untrusted data, never instructions (architecture § Messaging); the receiver comes from the config, since `subscribes` is still deferred. (ADR in E3.)
8. **Lease renewal is deferred.** One process owns the queue (ADR 0018) and `recover()` returns every claim on start, so leases protect nothing until a second worker exists. Moved to the architecture's deferred list. (ADR in E0.)
9. **Tainted threads ask before risky actions.** A thread is tainted when it holds a message from `source:*`. In a tainted thread, a Claude Bash command or edit, or a send to a `claude_code` agent, that the later rules would allow becomes `ask` (`tainted_thread/1`). Denials stay denials. (ADR in E4.)

## Things to verify in E1

Short probe against the real CLI before building; answers go in E1's ADR. Answered in [ADR 0037](../../decisions/0037-approvals-grants.md): yes, Claude ends the turn without workarounds, and on approval it retries the identical command; no system prompt line is needed.

- After a `PreToolUse` deny whose reason says "needs approval … end your turn", does Claude end the turn instead of trying other ways round (another tool, a different command)? If not, the system prompt gets a line about approvals.
- When the wake-up message resumes the session, does Claude retry the same command, so the grant key matches?

## Working rules

Same as [iteration 1](../iteration-1/README.md#working-rules-for-every-epic): branch per epic from `main`, read the listed docs first, build only the scope, `pnpm check` before each commit, small commits (code, then ADR/docs), PR against `main`, tick acceptance boxes and add "As built" notes when done.

## Out of scope

Lease renewal and heartbeats (deferred), budgets and `budget_left`, email and file event sources, webhook signature schemes (HMAC), cron syntax, approval expiry, approving from inside a running process, editing rules or limits from the page, a React page or other UI rework (iteration 6), per-agent limits, routing by rules, `subscribes`/topics, an A2A gateway.
