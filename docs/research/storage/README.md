# Storage: what to do about the agents database

The agent details page takes seconds to open. This note measures six ways of storing the same data and recommends one. Raw tables: [results.md](results.md). Script: `scripts/storage-bench.ts` (it reads a copy of the live file; nothing in the repo or the live database changes).

## Variants

- **A**: today.
- **B**: A without `$.decision.detail` in `turn_steps.data_json`.
- **C**: B with one file per table (the 10 biggest attached).
- **D**: B plus a 7-day history file read through `UNION ALL` views.
- **EB**: Postgres 17 with B's data.
- **F**: A with a 2 GB cache and 3 GB mmap.

## Results (median of warm runs, ms)

| workload | A | B | C | D | EB | F |
|---|---|---|---|---|---|---|
| agent details | 2166 | **18** | 19 | 68 | 148 | 2437 |
| turn commit | 22.7 | **6.8** | 27.5 | 6.0 | 140 | 28.5 |
| scorecard | 270 | 265 | 209 | 1925 | 4362 | 188 |
| metrics | 247 | 149 | 137 | 128 | 253 | 93 |

- **Agent details** is the problem. A returns 362 MB of JSON and spends about 1 s just parsing it; B returns 2.4 MB. B is about 120 times faster than A. F does not help: the 361 MB still has to be read and parsed, so cache settings cannot remove the cost.
- **Task list and single threads** are within a few ms in every variant (0.6 to 0.8 ms per thread, 14 ms for the list). EB is slower by a few ms per thread (4.3 ms).
- **Files**: B, C and D are all about 265 MB. A is 2619 MB.
- C and D buy little over B and cost something: C's commit is 4 times slower than B's (the cause was not isolated), and D's scorecard is 7 times slower, because of the `UNION ALL` views (rewritten queries might avoid part of that).

## Caveats

- `drop_caches` was denied, so "first" is not truly cold. The machine was shared (mean load 7.5 to 18.6 on 6 CPUs). Variants were interleaved, so compare within a table, not between tables. Agent details for A and F had 5 warm runs, in a separate pass from B, C, D and EB (25 each).
- Postgres ran with default settings (128 MB `shared_buffers`) in a local container, with mechanically translated queries and one INSERT per row. A tuned version with batched inserts would do better. 3 of 78,199 steps were left out because the loader's escape cleaning made them invalid for jsonb. Postgres has an advantage these numbers do not show: its client is async, so a slow query does not block the event loop (parsing a large result still would).
- Commits across attached files in WAL mode are atomic per file only, not across files, after a power loss. This is from memory of the SQLite documentation on ATTACH; **I could not read that page, so it was not checked.** It matters for C and D only.

## Recommendation

**Do B.** Drop `decision.detail` from stored steps. It fixes the page (2166 to 18 ms), keeps commits fast, and shrinks the file about 10 times. It needs no new file, process or dependency.

**Do not shard, add a history file or move to Postgres now.** B is already fast on every workload, and each of those costs more than it gains today. What would reopen each one:

| option | reopen when | kind |
|---|---|---|
| Shard (C) | commits fail with `SQLITE_BUSY`, or turn-commit p95 stays above 100 ms, because writers wait on each other | measurement |
| Shard (C) | the single file becomes too big to back up or copy comfortably | judgement |
| History file (D) | the scorecard or metrics scan in B passes about 1 s warm on the live file | measurement (the 1 s limit is judgement) |
| History file (D) | queries are rewritten so the views no longer cost 7 times the scorecard | measurement |
| Postgres | more than one machine, or more than one process, must read or write the data | requirement |
| Postgres | a synchronous query is seen to stall the event loop for users, after B is in | measurement |
| Postgres | a tuned run (batched inserts, sized `shared_buffers`) matches B within about 2 times on commit and scorecard | measurement (the 2 times is judgement) |

## Growth

B is projected to grow by about 470 to 770 MB a month. That overstates the long run: the largest table in B, `gate_traces` (104 of 265 MB), is already capped by age and size ([ADR 0153](../../decisions/0153-gate-decision-traces.md): 30 days, 200 MB), so its share stops growing. The reads that grow with total history are the **scorecard** (265 ms) and **metrics** (149 ms) scans; they are what to watch. Re-run `pnpm tsx scripts/storage-bench.ts run` on a fresh copy when the file passes about 1 GB (judgement) and compare those two rows with the table above.
