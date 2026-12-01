# 0050. Parallel turns in one process

- Status: accepted
- Date: 2026-12-01

## Context

Instances only help if they can run at the same time ([iteration 7](../plan/iteration-7/README.md), decision 5). The dispatcher ran one turn at a time (ADR 0020): one long Claude turn held up every other agent. [ADR 0036](0036-lease-renewal-deferred.md) deferred leases "until a second worker, or turns running in parallel, need them".

## Decision

- **Up to N turns at once, in the one process that owns the queue.**
  - `Dispatcher.runUntilIdle({ parallel })` claims until N turns run or nothing is claimable. A freed slot is refilled at once.
  - While slots are free, it polls the queue every `pollMs` for messages that arrive during long turns, and calls `onTick`, which `serve` and `run` use to fire schedules.
  - It returns when nothing runs and nothing is claimable.
  - `run` and `serve` take `--parallel <n>` (1–64, default 4). `--parallel 1` gives the old behaviour exactly: claim, run, repeat.
- **Never two turns of one instance** (ADR 0049): the claim skips busy instances.
- **Pausing:** a `rules_error` pause (ADR 0031) stops new claims. Turns already running finish, and the loop sleeps and retries as before.
- **What is shared:** the rules engine, the SQLite connection, the event bus and the turn registry. Each is used synchronously between awaits on Node's single thread. A turn's commit is still one transaction (ADR 0014).
- **Leases stay deferred**, the ADR 0036 deferral restated:
  - Parallel turns in one process do not need them. No other worker can take over a claim.
  - `recover()` still returns every claimed message to `queued` when the process starts, so a crash replays all interrupted turns.
  - A second process on the same database is still the trigger to revisit this.
- **Live state per turn:**
  - `model_call` and `tool_result` events carry `messageId`.
  - The server counts running turns per agent: the card says `thinking` while any run, and `running` gives the number.
  - The page tracks running turns by message, so each event lands in its own thread, the card shows `thinking · 2`, and the chat shows one "is thinking" line per running turn.

## Consequences

- A long Claude turn no longer blocks other agents, or the same instantiated agent in other threads.
- More turns at once means more model calls at once. The OpenRouter free tier's daily limit is reached sooner, and `--parallel 1` stays available.
- Schedules now fire between polls during busy periods, not only when the queue is empty.
