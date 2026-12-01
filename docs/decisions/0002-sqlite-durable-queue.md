# 0002. SQLite durable queue, single writer, behind a Store interface

- Status: accepted; lease renewal is deferred by [0036](0036-lease-renewal-deferred.md)
- Date: 2026-12-01

## Context

No message may be lost if the process dies. Postgres, Redis and NATS were considered; for one user on one machine they add a service to run without adding safety.

## Decision

Messages live in a SQLite table (via `better-sqlite3`, WAL mode, fsync on commit), written before the sender gets an ok. Status flows `queued -> claimed -> done` (or `failed` after N attempts). A message is marked `done` only after its turn is saved; unfinished claims are redelivered on restart. Delivery is at-least-once and handling is idempotent by message id.

Conditions:

- **Single writer.** Only the server process opens the database. Other processes (Claude Code, the agentbus MCP server) go through the server API.
- **`Store` interface.** All storage goes through it. Iteration 1: `enqueue`, `claimNext`, `complete`. Later: `renew`, `saveStep`, and so on.
- **Leases with heartbeat renewal** for long turns arrive in iteration 5.

## Consequences

- One file, easy backups, no extra service.
- Concurrency is limited to one writer; acceptable at this scale.
- Moving to Postgres later is a new `Store` implementation, not a rewrite.
