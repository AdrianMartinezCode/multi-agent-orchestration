# E0. Thread facts and limits

Status: done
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

- [x] Two fake native agents that always reply to each other stop: the last send is `denied by hop_limit` or the next turn `denied by turn_limit`, and `runUntilIdle` returns `idle`.
- [x] Changing `max_thread_turns` in `rules/limits.pl` changes the limit on the next turn without a restart.
- [x] With a broken rules file, a queued message stays `queued` with its attempts unchanged; after the fix it runs.
- [x] The human's own posts are never limited (`human_any/0` comes first).

## ADRs to write

- [0035](../../decisions/0035-thread-limits-turn-check.md): thread context as facts; limits in `rules/limits.pl`; the turn check; `rules_error` pauses (README decisions 1–4; supersedes the cap in ADR 0014).
- [0036](../../decisions/0036-lease-renewal-deferred.md): lease renewal deferred (README decision 8).

## Out of scope

Approvals, taint (E4 adds `tainted` to the thread context), per-agent limits, budgets.

## As built

- `GateInput.thread: ThreadContext` (`{ id, hops, turns }`), built by `threadContext(store, message)` in `src/thread-context.ts`. `ActContext` carries it: native turns compute it once per turn; agentbus and `/gate` compute it per call. Store: `threadTurns(thread)` (`src/store/threads.ts`) and `unclaim(id)`.
- Facts `thread_hops/1` and `thread_turns/1` (declared `dynamic`); `Action` `{ kind: "turn" }` → `[turn]`.
- `rules/limits.pl`: `max_hops(10)`, `max_thread_turns(30)`, not `dynamic`, so a deleted file fails closed with `rules_error/0`. `hop_limit/1` and `turn_limit/1` sit right after `human_any/0`. A `turn` with no thread facts is denied.
- `Dispatcher` takes the gate. It loads the spec, then checks the turn before `turn_started`:
  - deny → audit row and `fail` in one transaction, then `turn_finished` `failed`;
  - `rules_error/0` → `unclaim` and `runOnce()` returns `"paused"`, with no events and no `onTurn`.
  
  `runUntilIdle` stops with `"idle" | "paused" | "max_turns"` and has no default cap. `run` sleeps on anything but `"worked"`; `run --once` prints a paused line.
- `log` and the page show a denied turn as `✗ turn denied by turn_limit`.
- Tests: `test/limits.test.ts` (ping-pong stops at `hop_limit/1` after 11 turns and goes idle; denied turn; pause on `rules_error`; thread turn count). Limit contract cases in `test/gate.cases.ts`. Reload of `limits.pl` and a missing `limits.pl` in `test/prolog-gate.test.ts`. Unclaim in `test/store.test.ts`. Thread facts in `test/prolog-facts.test.ts`. The `maxTurns` ping-pong test in `test/loop.test.ts` was replaced.
- The test harness takes an optional gate wrapper (`setup(..., { gate })`) to force a turn decision.
