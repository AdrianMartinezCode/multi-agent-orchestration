# 0171. Cheaper eval reads

- Status: accepted
- Date: 2026-12-21

## Context

`GET /api/evals/scorecards` froze the server. On the live database (2 GB, 56k audit rows, 35 targets) the scorecards view took 8.8 s on the first run and 2.2 to 6 s warm, all of it on the event loop: the facts SQL of every target, the calibration rebuilt per target, and one sync `git log` per target. The page's nav ("N to label") also fetched the label queue (`/api/evals/labels/queue?limit=500`) on every page load and every view change.

Where the time went, profiled on a copy of the database (35 targets, a noisy machine with `loadavg` 4 to 15 on 6 CPUs, so the shares are rough and the label queue's 1.7 s once seen was I/O contention: the queue itself took 1 to 13 ms):

- The facts SQL was about 85 percent of the view. Its `denials` subquery (`evals/adapters/sqlite.ts`) joins `audit a ON a.message_id = m.id AND a.agent = mt.agent AND a.decision = 'deny'`. `audit` had no index on `message_id`, so SQLite built an automatic index over all audit rows on each of the 35 executions. With an index on `audit(message_id)` the facts took 460 ms instead of 1839 ms and the view 855 ms instead of 2172 ms, with identical output.
- `scorecardFor` rebuilt `calibrationLookup(calibrationRows(...))` for each target although it does not depend on the target (48 to 238 ms).
- `GitVersions` ran `execFileSync` per target inside the request (0.55 to 1.2 s).

## Decision

Tier T2: it copies patterns already in the repo and adds no layer.

1. **Index** `audit_message` on `audit (message_id)`, in `SCHEMA` after the audit table (next to `gate_traces_audit` and `messages_thread`). `openDatabase` runs `SCHEMA` on every open, so an existing database gets it at its next start (119 ms on the 2 GB copy); no `user_version` bump, since it is a core table index and not a feature migration. `message_id` alone: the `agent` and `decision` terms cut too little to pay for a wider index. `SCORECARD_FACTS_SQL` is exported so a test reads its query plan.
2. **Calibration once per view.** `calibrationOf(store)` holds the old body (undefined when the store has no `labels` or `judgedItems`); `scorecardFor` takes `opts.calibrated` and falls back to `calibrationOf`; `scorecardsView` computes it once. `sampledGrades` stays per target.
3. **Git off the event loop, in the HTTP route only.** `gitVersionsFor(dirs, since)` runs the same `git -C dir log --format=… [--since=…] -- .` per unique folder with async `execFile`, at most 8 at once, and answers `VersionSource.commits` from the results (keyed by folder and `since`); a key it was not asked for falls back to `GitVersions`. `GitVersions` and `gitVersionsFor` share `gitArgs` and `parseLog`, and a git failure gives `[]` in both, so the output is the same by construction. The route needs the folders before the view runs, so `scorecardTargets(input, query)` is extracted from `scorecardsView` (bucket check, targets, `not_found`, same order) and the handler is `async`.
4. **Nav count from a light endpoint.** `GET /api/evals/labels/count` answers `{ "total": n }` from `labelCount`, which shares a private `unlabelled(store)` with the queue (the human-label filter) and makes no `taskRating` call. The page fetches it on load, on the refresh signal and after a label is sent, not when the view changes. The queue endpoint, `labelQueueView`, `LabelQueue.tsx` and the label POST are unchanged.

## Rejected

- **A cache of `scorecardsView`.** Eleven tables feed it, written by core and by several features, and `since=28d` moves with the clock; a missed invalidation shows a wrong scorecard.
- **A worker thread (or a second connection).** It needs a second read-only connection and the feature wiring (`wireFeatures`, the definitions) copied into the worker, to take out about 0.5 s of sync SQL that is left after the index. The agent tool (`eval_read` op `scorecard`) and the CLI would stay sync anyway.
- **One `git log` per repo.** The output would have to be split per folder and proven the same as the per-folder `git log -- .`; the per-target calls keep their arguments, so the history of a folder stays what git says for that folder.
- **A composite index** `(message_id, agent, decision)`, and other indexes: bigger, and noise at today's row counts.
- **Async everywhere.** `FeatureTool.execute` is sync, so the agent tool and the CLI stay sync; they gain the index and the calibration change but still run git inline.

## Consequences

- The scorecards route does less work (the index alone took the facts from 1839 to 460 ms) and the git part no longer holds the loop. The facts SQL and `sampledGrades` still run on the loop.
- Each audit insert writes one more B-tree entry; negligible at the gate's insert rate.
- Output is meant to be identical: the index alone gave the same output on the copy, and tests compare the view with the old per-target result.

## Before and after

Reference: the profile above, on a copy of the live database (2 GB, 56k audit rows, 35 targets). Each `TBD` is measured on a copy with the same method before and after this change, and filled in from that measurement.

| | Reference (profile) | Before | After |
|---|---|---|---|
| Scorecards view, first run | 8.8 s | TBD | TBD |
| Scorecards view, warm | 2.2 to 6 s | TBD | TBD |
| Facts SQL, 35 targets | 1839 ms | TBD | TBD (index alone: 460 ms) |
| Scorecards view with the index alone | 2172 ms before, 855 ms after | TBD | TBD |
| Calibration, once per target | 48 to 238 ms | TBD | TBD (once per view) |
| `git log`, per view | 0.55 to 1.2 s, on the loop | TBD | TBD (async, off the loop) |
| Event-loop stall during `GET /api/evals/scorecards` | not measured | TBD | TBD |
| `GET /api/evals/labels/queue?limit=500` | 1 to 13 ms | TBD | TBD |
| `GET /api/evals/labels/count` | none | none | TBD |
| `SqliteStore` open (builds the index once) | 119 ms | TBD | TBD |

The label queue was cheap in the profile, so the count endpoint saves a request body and a per-task rating lookup rather than seconds; the nav count no longer depends on queue size and no longer reloads on a view change.

## Known limits

- The facts SQL still runs on the event loop for the HTTP route, and the agent tool (`eval_read` scorecard) and the CLI stay sync and still run git inline.
- With more than 500 waiting items the open label queue (which asks for `limit=500`) reports 500 to the nav until the next count fetch; the count endpoint itself has no limit.
- The profile numbers are from one copy of one database on a noisy machine (`loadavg` 4 to 15 on 6 CPUs); read them as a range, not a figure.
