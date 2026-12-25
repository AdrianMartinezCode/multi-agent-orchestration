# 0187. A locked database does not end the server, a failed loop does

- Status: accepted
- Date: 2026-12-25
- Extends: [0018](0018-hono-server-token-cookie.md), [0109](0109-server-close-drops-connections.md)

## Context

On 2026-12-25 `serve` logged `database is locked` one second after a turn ended,
while `evals judge` ran in another process on the same database. Its loop ended
and the CLI closed the store, but the HTTP server kept the process alive: every
`/api` request answered 500 and systemd saw nothing to restart.

`busy_timeout` is 5 s, so a wait would have lasted longer than that second. Our
transactions began with a plain `BEGIN`, which takes the write lock at the first
write. When such a transaction has read first, SQLite does not wait for another
writer: it fails at once. `tasks.append` and `tasks.setState` do this on every
turn of a task, and the CLI commands write to the same database.

## Decision

- Transactions that may read before they write use `BEGIN IMMEDIATE`, in
  `store.transaction` and in the stores. They wait up to `busy_timeout`.
- A lock that lasts longer does not end the loop. A queue poll that meets
  `SQLITE_BUSY` is logged and tried again on the next tick.
- The write that starts or ends a turn (`whenFree`) is tried again each second
  until the database is free, so a finished turn is committed, not run again.
  No new turn starts while the dispatcher has such a write waiting.
- Only `SQLITE_BUSY` is retried. Any other error ends the loop, and `serve`
  then closes the server within the limit of ADR 0109, closes the store and
  exits with code 1. The next process requeues claimed messages.

## Consequences

- A read-only `store.transaction` also takes the write lock for its duration.
- better-sqlite3 is synchronous: while the server waits for a lock, up to 5 s at
  a time, it answers no request. A long lock makes the page slow, not dead.
- There is no limit on the retries: a restart would meet the same lock. The log
  has a line for each attempt.
- Writes in the middle of a turn (an audit row, a session id) are not retried.
  A lock over 5 s there fails that tool call or that attempt, as before.
