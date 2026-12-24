# Slow eval reads freeze the server

The full spec file (runs/t_9af44acc/SPEC.md) was not readable from the builder
workspace; this is the summary the lead handed over, so later pieces read it
from the branch. Replace it with the full spec if the lead provides it.

Built in four chained pieces, because one build task timed out twice.

## Piece 1: the audit index and once-per-view calibration

1. `CREATE INDEX IF NOT EXISTS audit_message ON audit (message_id);` in SCHEMA
   (src/adapters/sqlite/schema.ts), right after the audit table, with a comment
   naming the ADR (number decided in piece 4). No user_version bump, no other
   index. The `denials` subquery of the scorecard facts SQL joins audit on
   message_id; SQLite builds an automatic index over about 56k audit rows 35
   times per scorecards view. On a DB copy the index cut the facts SQL from
   1839 to 460 ms with identical output.
2. Export the facts SQL from src/features/evals/adapters/sqlite.ts as
   `SCORECARD_FACTS_SQL` (no SQL change).
3. In src/features/evals/app/scorecard.ts extract
   `calibrationOf(store): IsCalibrated | undefined`; `scorecardFor` takes an
   optional `opts.calibrated`. `scorecardsView` calls `calibrationOf` once
   before its per-target loop. `sampledGrades` stays per target. Output stays
   identical.

Tests: test/features/evals/audit-index.test.ts (fresh DB has the index, a DB
without it gets it back on reopen, the query plan of SCORECARD_FACTS_SQL has no
automatic index on audit and uses audit_message); scorecard.test.ts
(scorecardsView reads labels() and judgedItems() once each and equals the
per-target result).

## Later pieces

Pieces 2 to 4 (git log reads, labels count route, nav, ADR) are described in
the full spec.
