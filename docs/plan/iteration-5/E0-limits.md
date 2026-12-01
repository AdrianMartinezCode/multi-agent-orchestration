# E0. Thread facts and limits

Status: planned
Depends on: none
Read first: [README decisions 1–4 and 8](README.md), ADR [0014](../../decisions/0014-atomic-turn-commit.md), [0032](../../decisions/0032-prolog-facts.md), [0033](../../decisions/0033-prolog-decide-clauses.md), [0034](../../decisions/0034-rules-folder-reload-one-gate.md), `src/dispatcher.ts`, `src/act.ts`, `src/server/gate-route.ts`

## Goal

A ping-pong between agents stops at a limit set in `rules/`, decided by the gate, and a broken rules file pauses the queue instead of failing it.

## Scope

- `GateInput.thread?: { id: string; hops: number; turns: number }`, filled by every caller from the store:
  - `runTool` (native turns and agentbus) and `/gate`: the trigger message's thread and hops.
  - `turns`: committed turns in the thread (a store query over `turns` joined to `messages`).
- `src/prolog/facts.ts`: facts `thread_hops(N)` and `thread_turns(N)` for the current decision; none when `thread` is absent.
- `Action` gains `{ kind: "turn" }`; `actionTerm` gives `[turn]`.
- `rules/limits.pl`: `max_hops(10).` and `max_thread_turns(30).`
- `rules/gate.pl`, after `human_any/0`:
  - `hop_limit/1`: a `send` when `thread_hops(H)`, `max_hops(M)`, `H + 1 > M` → deny.
  - `turn_limit/1`: `turn` → deny when `thread_turns(T) >= M`, else allow. (Placed so `turn` never reaches `default_deny/0`.)
- `Dispatcher`: after claiming, ask the gate about `turn` for the receiving agent with its spec and thread.
  - `deny` → `store.fail(id, "denied by turn_limit")`, audit row, `turn_finished` with status `failed`.
  - `rules_error/0` → the message goes back to `queued` without using an attempt (a new `store.unclaim(id)`), and `runOnce` reports `idle` so `run`/`serve` sleep and retry later.
- `runUntilIdle` drops `DEFAULT_MAX_TURNS`; `maxTurns` stays as an optional argument for tests.
- Contract cases for `hop_limit/1` and `turn_limit/1` in `test/gate.cases.ts`.
- Docs: move lease renewal to the architecture's deferred list.

## Acceptance

- [ ] Two fake native agents that always reply to each other stop: the last send is `denied by hop_limit` or the next turn `denied by turn_limit`, and `runUntilIdle` returns `idle`.
- [ ] Changing `max_thread_turns` in `rules/limits.pl` changes the limit on the next turn without a restart.
- [ ] With a broken rules file, a queued message stays `queued` with its attempts unchanged; after the fix it runs.
- [ ] The human's own posts are never limited (`human_any/0` comes first).

## ADRs to write

- Thread context as facts; limits in `rules/limits.pl`; the turn check; `rules_error` pauses (README decisions 1–4; supersedes the caps in ADR 0014).
- Lease renewal deferred (README decision 8).

## Out of scope

Approvals, taint (E4 adds `tainted` to the thread context), per-agent limits, budgets.
