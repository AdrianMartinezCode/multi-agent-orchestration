# E5. Database tab and the checklist

Status: planned
Depends on: E0, E3, E4
Read first: [README decision 8](README.md), `src/store/schema.ts`

## Goal

The human can browse the stored data, and the whole iteration is checked by hand.

## Scope

- `GET /api/db/:table?before=<seq or time>&limit=<n>`: only the allow-listed tables, newest first, `limit` up to 200; unknown table → 404. Columns as stored; JSON columns parsed.
- A "Database" tab: table picker, rows in a table with expandable long cells, "older" paging. No edit controls.
- Manual checklist items 2–7 with `pnpm cli serve`, notes in As built.
- Iteration close: iteration README status, CLAUDE.md status, architecture row 6.

## Acceptance

- [ ] API test: each allowed table returns rows newest first with paging; `sqlite_master` or an unknown name is 404; a write method is 404/405.
- [ ] Component test: switching tables and paging call the API.
- [ ] Manual: README checklist items 2–7, notes in As built.

## ADRs to write

- The database tab is read-only and allow-listed (README decision 8).
