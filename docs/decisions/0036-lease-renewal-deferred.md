# 0036. Lease renewal deferred

- Status: accepted
- Date: 2026-12-01
- Supersedes: "leases with heartbeat renewal arrive in iteration 5" in [0002](0002-sqlite-durable-queue.md)

## Context

ADR 0002 planned leases with heartbeat renewal for long turns in iteration 5, and the `messages` table has an unused `lease_until` column. A lease protects a claim from a second worker that would otherwise take it over. Today one process owns the queue (ADR 0018), the dispatcher runs one turn at a time, and `recover()` returns every claimed message to `queued` when that process starts.

## Decision

Do not build leases or heartbeats. They move to the architecture's deferred list until a second worker, or turns running in parallel, need them. `lease_until` stays unused.

## Consequences

- No timer or renewal code to keep correct.
- A crash still replays the interrupted turn on the next start, as before.
- Running two `serve`/`run` processes on one database stays unsupported. A second worker is the trigger to revisit this.
