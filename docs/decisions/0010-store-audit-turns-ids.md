# 0010. Store: audit and turns tables, UUID ids with a sequence for order

- Status: accepted
- Date: 2026-12-01

## Context

ADR 0002 defines the `messages` table and the `Store` interface (`enqueue`, `claimNext`, `complete`). Iteration 1 also needs to:

- show every gate decision in `log`, including denied sends, which never become messages;
- keep a record of what each turn produced (final text, tool calls), including a planner's final answer to a human;
- let the loop put a message back for redelivery when a turn fails, without waiting for a restart;
- order messages reliably for FIFO delivery and for `log`.

## Decision

- **`audit` table:** one row per gate decision (`agent`, `action`, `args_json`, `decision`, `rule`, `message_id`, `created_at`). `message_id` is the message whose turn produced the action, which links the row to a thread.
- **`turns` table:** one row per completed turn, keyed by the triggering `message_id` (`output_text`, `tool_calls_json`). `saveTurn` replaces on conflict, so a replayed turn does not duplicate it.
- **`log`** merges messages, audit rows and turns in time order, optionally for one thread.
- **Ids:** `crypto.randomUUID()` for message ids. Order comes from an `INTEGER PRIMARY KEY AUTOINCREMENT` `seq` column, not from the id or the clock. No ULID dependency.
- **Extra `Store` methods** beyond ADR 0002: `release(id, error)` (claimed → queued, error kept), `fail(id, reason)`, `recover()`, `get(id)`, `history(agent, thread, limit)`, `audit`, `saveTurn`, `log`, `transaction(fn)`.
- **Attempts:** `claimNext` increments `attempts`. A queued message that already used `maxAttempts` (default 3) is marked `failed` instead of claimed.
- **Schema version** is kept in SQLite's `user_version` pragma; the schema is created on open. No migration tool until a schema change needs one.

## Consequences

- Denials and final answers are visible in `log` without inventing fake messages.
- The loop can commit outgoing messages, audit rows, the turn record and `complete` in one `transaction`, which the atomic turn commit in E5 relies on.
- `log` ordering between sources falls back to timestamps (millisecond resolution), with ties broken message → audit → turn. Good enough for a single process; revisit if ordering bugs appear.
- A Postgres store would need the same three tables and a sequence; the interface does not change.
