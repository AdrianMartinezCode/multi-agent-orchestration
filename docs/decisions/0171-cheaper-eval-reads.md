# 0171. Cheaper eval reads

- Status: accepted; the rejection of "other indexes" is superseded by [0193](0193-indexes-for-the-slow-reads.md)
- Date: 2026-12-21

## Context

`GET /api/evals/scorecards` froze the server. On the live database (2 GB, 56k audit rows, 35 targets) the scorecards view took 8.8 s on the first run and 2.2 to 6 s warm, all of it on the event loop: the facts SQL of every target, the calibration rebuilt per target, and one sync `git log` per target. The page's nav ("N to label") also fetched the label queue (`/api/evals/labels/queue?limit=500`) on every page load and every view change.

Where the time went, profiled on a copy of the database (35 targets, a noisy machine with `loadavg` 4 to 15 on 6 CPUs, so the shares are rough and the label queue's 1.7 s once seen was I/O contention: the queue itself took 1 to 13 ms):

- The facts SQL was about 85 percent of the view. Its `denials` subquery (`evals/adapters/sqlite.ts`) joins `audit a ON a.message_id = m.id AND a.agent = mt.agent AND a.decision = 'deny'`. `audit` had no index on `message_id`, so SQLite built an automatic index over all audit rows on each of the 35 executions. With an index on `audit(message_id)` the facts took 460 ms instead of 1839 ms and the view 855 ms instead of 2172 ms, with identical output.
- `scorecardFor` rebuilt `calibrationLookup(calibrationRows(...))` for each target although it does not depend on the target (48 to 238 ms).
- `GitVersions` ran `execFileSync` per target inside the request (0.55 to 1.2 s).

## Decision

Tier T2: it copies patterns already in the repo and adds no layer.

1. **Index** `audit_message` on `audit (message_id)`, in `SCHEMA` after the audit table (next to `gate_traces_audit` and `messages_thread`). `openDatabase` runs `SCHEMA` on every open, so an existing database gets it at its next start (1.35 s on the 2 GB copy, once); no `user_version` bump, since it is a core table index and not a feature migration. `message_id` alone: the `agent` and `decision` terms cut too little to pay for a wider index. `SCORECARD_FACTS_SQL` is exported so a test reads its query plan.
2. **Calibration once per view.** `calibrationOf(store)` holds the old body (undefined when the store has no `labels` or `judgedItems`); `scorecardFor` takes `opts.calibrated` and falls back to `calibrationOf`; `scorecardsView` computes it once. `sampledGrades` stays per target.
3. **Git off the event loop, in the HTTP route only.** `gitVersionsFor(dirs, since)` runs the same `git -C dir log --format=… [--since=…] -- .` per unique folder with async `execFile`, at most 8 at once, and answers `VersionSource.commits` from the results (keyed by folder and `since`); a key it was not asked for falls back to `GitVersions`. `GitVersions` and `gitVersionsFor` share `gitArgs` and `parseLog`, and a git failure gives `[]` in both, so the output is the same by construction. The route needs the folders before the view runs, so `scorecardTargets(input, query)` is extracted from `scorecardsView` (bucket check, targets, `not_found`, same order) and the handler is `async`.
4. **Nav count from a light endpoint.** `GET /api/evals/labels/count` answers `{ "total": n }` from `labelCount`, which shares a private `unlabelled(store)` with the queue (the human-label filter) and makes no `taskRating` call. The page fetches it on load, on the refresh signal and after a label is sent, not when the view changes. The queue endpoint, `labelQueueView`, `LabelQueue.tsx` and the label POST are unchanged.

## Rejected

- **A cache of `scorecardsView`.** Eleven tables feed it, written by core and by several features, and `since=28d` moves with the clock; a missed invalidation shows a wrong scorecard.
- **A worker thread (or a second connection).** It needs a second read-only connection and the feature wiring (`wireFeatures`, the definitions) copied into the worker, to take out the 0.5 to 1 s of sync SQL that is left after the index. The agent tool (`eval_read` op `scorecard`) and the CLI would stay sync anyway.
- **One `git log` per repo.** The output would have to be split per folder and proven the same as the per-folder `git log -- .`; the per-target calls keep their arguments, so the history of a folder stays what git says for that folder.
- **A composite index** `(message_id, agent, decision)`, and other indexes: bigger, and noise at today's row counts.
- **Async everywhere.** `FeatureTool.execute` is sync, so the agent tool and the CLI stay sync; they gain the index and the calibration change but still run git inline.

## Consequences

- The scorecards route does less work (the index alone took the facts from 1839 to 460 ms) and the git part no longer holds the loop. The facts SQL and `sampledGrades` still run on the loop.
- Each audit insert writes one more B-tree entry; negligible at the gate's insert rate.
- Output is meant to be identical: the index alone gave the same output on the copy, and tests compare the view with the old per-target result.

## Before and after

Measured on a copy of the 2 GB `data/agents.db` made with a read-only backup, calling an in-process Hono app, 35 targets. Two alternating before and after pairs, shown as run 1 / run 2. The first "before" run covered only 31 targets (the plugin registry was not loaded), so run 2 is the like-for-like comparison.

| | Before (run 1 / run 2) | After (run 1 / run 2) |
|---|---|---|
| Store open | 11 / 28 ms | 1353 ms (first open, builds the index) / 16 ms (second open) |
| `GET /api/evals/scorecards?since=28d`, cold | 4208 / 5869 ms | 2971 / 1550 ms |
| Same, warm median | 4718 / 5549 ms | 1229 / 1089 ms |
| Same, warm max | 5673 / 6296 ms | 1434 / 1139 ms |
| Max event-loop stall during the scorecards calls | 5663 / 6286 ms | 2076 / 950 ms (worst on the cold call) |
| `GET /api/evals/labels/queue?limit=500`, median | 3 / 4 ms | 3 / 4 ms (unchanged) |
| `GET /api/evals/labels/count` (new), median | none | 2 / 6 ms, body `{"total":36}` |

Identity: the queue body is byte-identical in all four runs (sha256 prefix `0b36725a560d`). The scorecards body is identical with only the `since` timestamp masked (hash `6d3abf78bd23`, 35 targets).

Load during the runs: the 1-minute `loadavg` was 6.49, 5.89, 6.45 and 7.19 for before 1, after 1, before 2 and after 2, on 6 CPUs, so above the CPU count in three of the four; iowait was 1 to 16 percent and some other process wrote 2 to 25 MB/s. The stress probe of task t_0eb88149 was not running. Absolute times are inflated by this background disk load; read the ratio, not the milliseconds. The warm median fell by about 4 to 5 times.

The label queue was cheap (3 to 4 ms), so the count endpoint saves a request body and a per-task rating lookup rather than seconds; the nav count no longer depends on queue size and no longer reloads on a view change.

## Known limits

- The facts SQL still runs on the event loop for the HTTP route (about 1 s warm on the copy), and the agent tool (`eval_read` scorecard) and the CLI stay sync and still run git inline.
- The index is built at the first start after the upgrade (1.35 s on the 2 GB copy); later starts take 16 ms.
- With more than 500 waiting items the open label queue (which asks for `limit=500`) reports 500 to the nav until the queue is left, when the nav shows the fetched count again; the count endpoint itself has no limit.
- The profile numbers are from one copy of one database on a noisy machine (`loadavg` 4 to 15 on 6 CPUs); read them as a range, not a figure.
