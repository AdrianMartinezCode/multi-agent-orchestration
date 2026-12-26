# 0193. Indexes for the slow reads

- Status: accepted
- Date: 2026-12-26
- Supersedes: the "other indexes" line of [0171](0171-cheaper-eval-reads.md) (Rejected: "A composite index … and other indexes: bigger, and noise at today's row counts"). The rest of 0171 stands, the composite index included.

## Context

On the live database the requests for the log, the recent metrics and the scorecards took 3 to 8 s, all of it on the event loop. The row counts are no longer small. The log joined and sorted every message, decision and turn before its limit. The scorecard scanned every approval and question once per scored task and built a temporary index of task parents. Each target of a scorecards view also listed the eval tasks again.

## Decision

1. **Six indexes**: `messages_created`, `audit_created` and `turns_created` on `created_at`, so the log takes the newest rows of each table and the metrics the turns of a time range; `approvals_thread`, `questions_thread` and `tasks_parent`, for what the scorecard counts per scored task and for walking task trees.
2. **In the core schema** (`SCHEMA`), like `audit_message`: `openDatabase` builds them at the first open of an existing database. No `user_version` bump, as each column has been in its table since the table was made.
3. **The eval task list is read once per request** (`evalTaskIds()`) and given to each target's facts query.

## Consequences

- On a synthetic 1.1 GB database: the log went from 302 to 25 ms, the recent metrics from 431 to 11 ms, the scorecard facts from about 1400 to 700 ms.
- Each insert into these tables writes one more B-tree entry, and the file grows by the indexes.
- The first open after the upgrade builds all six and may be a CLI command. It was not timed on the live file (0171 measured 1.35 s for one index on a 2 GB copy), so do it with the server stopped.
