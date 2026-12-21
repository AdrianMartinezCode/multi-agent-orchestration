# 0171. Cheaper eval reads

- Status: accepted
- Date: 2026-12-21

## Context

`GET /api/evals/scorecards` froze the server. On the live database (2 GB, 56k audit rows, 35 targets) the route took 3 to 7 s, all of it on the event loop: the facts SQL of every target, the calibration rebuilt per target, and one sync `git log` per target. The page's nav ("N to label") also fetched the label queue (`/api/evals/labels/queue?limit=500`) on every page load and every view change.

Where the time went, measured on a copy of the database (35 targets, a noisy machine, so the shares are rough):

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

- The scorecards route answers in about a quarter of the time and holds the loop for about a fifth of the old stall. The facts SQL and `sampledGrades` still run on the loop, and the git part no longer does.
- Each audit insert writes one more B-tree entry; negligible at the gate's insert rate.
- Output is identical: on the copy the scorecards body had the same length before and after (116320 bytes) and differed in one field, `since`, which `since=28d` computes from the clock at each request (two runs of the same code differ there too); the queue body hash was equal. Tests compare the view with the old per-target result.

## Before and after

One machine, a read-only backup of `data/agents.db` per variant (made with SQLite's backup API, so the live file was only read), an in-process Hono app with `evalsRoutes` from `createApp` over the real agents and teams. Before is the base commit (27d5073), after is this change. Each request: one cold, then five warm. The stall is the longest gap between the ticks of a 5 ms timer while the request ran (5 ms is the floor, so "5" means no stall).

| | Before | After |
|---|---|---|
| `GET /api/evals/scorecards?since=28d`, cold | 3779 ms | 1599 ms |
| same, warm median / max | 3501 / 3587 ms | 985 / 1161 ms |
| event-loop stall during it, median / max | 3562 / 3779 ms | 701 / 902 ms |
| `GET /api/evals/labels/queue?limit=500` (36 items, 24120 bytes), cold / warm median | 4 / 3 ms, stall 5 ms | 4 / 3 ms, stall 5 ms |
| `GET /api/evals/labels/count` | 404 | 3 ms cold, 2 ms warm, stall 5 ms |
| `SqliteStore` open (the after open builds the index once) | 9 ms | 119 ms |

An earlier before run of the same copy gave a first request of 6907 ms and warm 3334 / 3686 ms (median / max); the numbers above are the second run. The after numbers vary from 778 to 1161 ms across the six requests, so read them as a range, not a figure.

The queue was cheap here (36 judged items), so the count endpoint saves a request body and a per-task rating lookup rather than seconds; the nav count no longer depends on queue size and no longer reloads on a view change.

**Disk load.** Before: `loadavg` 2.49 3.20 3.36 on 6 CPUs; `vmstat 1 5` showed wa 0 to 1 percent (bi 0 to 64, bo 0 to 284) and about 80 percent idle (its first line, an average since boot, shows wa 2). After: `loadavg` 2.22 3.07 3.31; wa 0 percent, bi 0, bo 0 to 1680, idle 76 to 79 percent. Both below the CPU count and no sign of disk wait; the stress probe of task t_0eb88149 (`probe-repeat`) was not running (`ps` showed none). The live server was up and idle in the background. The 2 GB copy sits in the page cache.

## Known limits

- The facts SQL still runs on the event loop: the loop stalls for about 0.6 to 0.9 s per scorecards request, in the HTTP route, and in the agent tool (`eval_read` scorecard) and the CLI, which stay sync and still run git inline.
- With more than 500 waiting items the open label queue (which asks for `limit=500`) reports 500 to the nav until the next count fetch; the count endpoint itself has no limit.
- The numbers are from one copy of one database on one machine, with a live server running next to the test.
