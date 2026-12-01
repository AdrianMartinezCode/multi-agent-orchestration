# E1. Durable store

Status: done
Depends on: E0
Read first: [architecture.md § Persistence and recovery](../../architecture.md#persistence-and-recovery), ADR [0002](../../decisions/0002-sqlite-durable-queue.md)

## Goal

A SQLite-backed `Store` that never loses a message: enqueued messages survive a crash, claimed-but-unfinished messages come back on restart, and every gate decision is recorded for `log`.

## Scope

- `better-sqlite3`, WAL mode, `synchronous = FULL`. Database path passed in (default `data/agents.db`; tests use a temp file, not `:memory:`, so restart can be tested).
- Schema created on open (no migration tool yet; a `schema_version` pragma is enough).
- `src/store.ts`: a `Store` interface and `SqliteStore` implementation.

```ts
interface Store {
  enqueue(msg: Omit<Envelope, "id" | "createdAt">): Envelope;   // returns stored envelope with id
  claimNext(agent?: AgentId): Envelope | null;                  // oldest queued → claimed, attempts++
  complete(id: string): void;                                   // claimed → done
  fail(id: string, reason: string): void;                       // after N attempts → failed
  recover(): number;                                            // claimed → queued; returns count. Called on startup.
  history(agent: AgentId, thread: string, limit: number): Envelope[]; // for context building
  audit(entry: AuditEntry): void;
  log(opts?: { thread?: string; limit?: number }): LogRow[];    // messages + audit rows, time-ordered
  transaction<T>(fn: () => T): T;                               // used by the loop to commit a turn atomically
  close(): void;
}
```

Tables:

```
messages(id TEXT PK, thread, from_agent, to_agent, kind, reply_to, body, hops,
         status, attempts, last_error, created_at, updated_at)
audit(id INTEGER PK, agent, action, args_json, decision, rule, message_id, created_at)
turns(message_id TEXT PK, agent, output_text, tool_calls_json, created_at)
```

- `turns` is written by the loop (E5) inside the same transaction as `complete`; the store only provides `saveTurn(...)`.
- IDs: ULID or `crypto.randomUUID()`; pick one (ULIDs sort by time, which helps `log`).
- `claimNext` must be a single statement or transaction so two claims can never take the same row.
- `lease_until` column is created but unused (leases are iteration 5); `recover()` returns every `claimed` row to `queued` since only one process runs.
- Max attempts constant (e.g. 3): `claimNext` skips rows over the limit and marks them `failed`.

## Acceptance (`test/store.test.ts`)

- [x] enqueue → claimNext returns it → complete → claimNext returns null.
- [x] FIFO per receiver; `claimNext("writer")` ignores messages for other agents.
- [x] Restart test: enqueue, claim, close the store without completing, reopen, `recover()` → message is claimable again with `attempts = 2`.
- [x] A message over max attempts ends `failed` and is not claimed again.
- [x] `transaction` rolls back both an enqueue and a complete when the callback throws.
- [x] `audit` + `log` return messages and a denial row in time order, with the rule text.

## ADRs to write

- The `audit` and `turns` tables and their role (cross-cutting decision 1 in the README).
- ID format.

Both → [ADR 0010](../../decisions/0010-store-audit-turns-ids.md).

## As built

- Added `release(id, error)` (claimed → queued with the error kept) so the loop (E5) can retry a failed turn without a restart, plus `get(id)` and `saveTurn(turn)`.
- Ids are `crypto.randomUUID()`; FIFO and `log` order come from an autoincrement `seq` column.
- `log` also returns turn records, so a final answer with no outgoing message is visible.
- `better-sqlite3` ships prebuilt binaries, so it needs no `allowBuilds` entry.

## Out of scope

Leases/heartbeat, topics, tasks, Postgres, a server API.
