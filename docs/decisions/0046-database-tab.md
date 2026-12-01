# 0046. The database tab is read-only and allow-listed

- Status: accepted
- Date: 2026-12-01

## Context

The human asked for a separate tab showing the stored data about agents ([iteration 6](../plan/iteration-6/README.md), requirement 4). The store is SQLite behind the `Store` interface (ADR 0002). The page is local and token-protected (ADR 0005, 0018). Agent output in the tables is untrusted text.

## Decision

- **Endpoints** (page token, same checks):
  - `GET /api/db`: the readable tables and their row counts.
  - `GET /api/db/:table?before=<rowid>&limit=<n>`: rows newest first by `rowid`, at most 200 per page (default 50). Each row has `_rowid`, and `next` is the cursor for older rows (null at the end).
  - Columns named `*_json` come back parsed.
- **Allow-list:** `messages`, `turns`, `turn_steps`, `audit`, `sessions`, `approvals`, `schedules`.
  - Any other name, including `sqlite_master`, is 404.
  - The table name in the SQL only ever comes from this list; `before` and `limit` are bound values.
  - No SQL from the client, and no write methods: other HTTP methods do not exist on these paths.
- **In the store:** the queries live in `src/store/browse.ts` (`store.tableCounts()` and `store.readTable()`), so SQLite stays behind the `Store` interface.
- **The page:** the header has Agents and Database tabs. The database tab has a table picker with counts, a grid whose columns are the union of the rows' keys, long or multi-line cells folded into `<details>`, and "Older rows" paging. Everything is rendered as text, and nothing edits.

## Consequences

- The human can see exactly what is stored without a SQLite client.
- Secrets are not in these tables: webhook secrets live in env vars (ADR 0038). The tab still shows prompts, messages and the local paths agents report, which is fine for a local, token-protected page.
- A new table is not shown until it is added to the list, on purpose.
