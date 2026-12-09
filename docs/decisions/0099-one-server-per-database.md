# 0099. One server per database

- Status: accepted
- Date: 2026-12-09
- Changes: [0036](0036-lease-renewal-deferred.md)

## Context

ADR 0036 left leases out: one process owns the queue, and `run` and `serve` call `recover()` on start to put every claimed message back in the queue. Nothing made sure there was only one process.

On 2026-12-09 a `serve` started by hand held port 7777 while the `agents-server` systemd unit (`Restart=always`, `RestartSec=5`) kept starting another `serve` on the same `data/agents.db`. Each start called `recover()` and only then failed to bind the port (`EADDRINUSE`): 386 restarts that day. Every 6 seconds the running server's claimed messages went back to `queued`, its dispatcher claimed them again, and the same turn ran two or three times at once. Turns ended with `Message … is queued, expected claimed` or `max attempts reached`, and the tasks of `ops` and `data-generator` failed. It looked like an `update_task` bug, since `update_task` was often the last call before the commit.

## Decision

- **`run` and `serve` lock the database before `recover()`**: they write their pid to `<db>.server.pid` (created exclusively). If the file names another running process, they exit with `another server (pid N) is using <db>` and touch nothing. A file left by a process that is gone is taken over.
- The lock is freed when `run` ends, when the process exits, and by a restart (ADR 0091) just before the new process starts.
- An in-memory database (tests) takes no lock. Other commands (`send`, `log`, `answer`, …) do not lock: they never recover claims.
- Leases stay deferred: one process still owns the queue; this only makes sure it is one.

## Consequences

- A second server on the same database fails at once and leaves the running turns alone. A supervised unit next to a server started by hand still restart-loops, but harmlessly; stop one of them.
- A server killed with SIGKILL leaves the file; the next start sees the pid is gone and takes it over. A reused pid that happens to be running would block the start until the file is removed; the error says so.
