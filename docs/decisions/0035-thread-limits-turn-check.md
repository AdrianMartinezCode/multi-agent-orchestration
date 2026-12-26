# 0035. Thread limits: thread facts, limits in rules/limits.pl, a gated turn check, rules_error pauses

- Status: accepted; the queue pause is superseded by [0195](0195-broken-teams-saved-tokens-mockups-curl.md)
- Date: 2026-12-01
- Supersedes: the `maxTurns` safety cap in [0014](0014-atomic-turn-commit.md)

## Context

Two agents that always answer each other never go idle. ADR 0014 stopped them with a crude cap: `runUntilIdle({ maxTurns })`, default 50, which only `run --once` used, so `serve` and `run` could loop forever. The architecture asks for a hop limit and a per-thread turn limit decided by the gate (iteration 5). Since iteration 4 the gate is Prolog, and TypeScript only normalises its input (ADR 0032).

## Decision

- **Thread context as facts.** `GateInput.thread` is `{ id, hops, turns }`:
  - `hops` is the hops of the message being handled;
  - `turns` is the count of committed turns triggered by messages in the thread (`store.threadTurns`).

  `threadContext(store, message)` builds it. Native turns compute it once at the start of the turn; agentbus and `/gate` compute it per call. The facts are `thread_hops(N)` and `thread_turns(N)`, and there are none when no thread is given.
- **Limits live in `rules/limits.pl`:** `max_hops(10)` and `max_thread_turns(30)`. They reload like any rule. If the file is missing, the rules that read it throw, and the gate fails closed with `rules_error/0`.
- **Two rules, right after `human_any/0`:**
  - `hop_limit/1`: a `send` is denied when `H + 1 > max_hops`. It applies only when `thread_hops` is known, so it comes before `can_message/2`.
  - `turn_limit/1`: decides the new `turn` action (`Action` `{ kind: "turn" }`, action list `[turn]`). It allows only when `thread_turns(T)` is known and `T < max_thread_turns`.
- **The dispatcher checks each turn.** After claiming a message and loading the receiver's spec, it asks the gate about `turn`:
  - **deny:** the message is failed with `denied by turn_limit`, and an audit row (action `turn`) is written in the same transaction.
  - **allow:** not audited; the turn record shows it.
- **`rules_error` pauses.** If the turn check gives `rules_error/0`, the message is unclaimed: back to `queued` with its attempt given back (`store.unclaim`).
  - `runOnce` returns `"paused"` and emits no events.
  - The poll loop sleeps and tries again.
  - `run --once` stops with "paused … the rules do not load".
- **`runUntilIdle` has no default cap.** `maxTurns` stays as an optional guard for tests.
- `log` and the page show a denied turn as `✗ turn denied by turn_limit`.

## Consequences

- `serve`, `run` and `run --once` all end a ping-pong the same way: with the default limits, the send from hop 10 is denied and the queue goes idle after 11 turns.
- A typo in `rules/` no longer burns queued messages' attempts. They wait until the rules load.
- A send that is not checked by the gate (the human's posts, `postFromHuman`) is not limited. The human starts threads at hop 0.
- The turn limit counts committed turns only. A turn that keeps failing is stopped by the attempts limit instead.
