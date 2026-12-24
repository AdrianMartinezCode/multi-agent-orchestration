# MEASURE: the steps repair on the bench copy

Piece 2b of the slow-steps plan. The repair is `src/adapters/sqlite/compact-steps.ts` (commit b780ca8d), run on a copy of `/home/amart/agentbus-bench/agents-2026-12-24.db` (the source was only read). The live `data/agents.db` was never opened and no server ran on a default port. Sizes are bytes unless a unit is named; MiB is 1024 x 1024.

Figures come from throwaway vitest scripts (not committed) that call `better-sqlite3` and the repo code directly. Machine: WSL2, warm file cache after the first scan.

## The database before

| Item | Value |
| --- | --- |
| File | 2,619,449,344 B (2498.1 MiB), no WAL, `user_version` 26 |
| `turn_steps` rows | 78,199 (32,226 tool_call rows without a detail, 16,172 with one, the rest other kinds) |
| `turn_steps` pages (dbstat) | 2,401,718,272 B (2290.4 MiB) |
| `gate_traces` pages | 109,326,336 B (104.3 MiB), 1,311 rows |
| `audit` rows | 60,298 |
| Detail inside the 16,172 steps | 2,334,754,514 B (2226.6 MiB), of which `trace` 2,050,353,603 B (1955.4 MiB) in only 966 steps |

So 16,172 steps (21 % of the rows) hold 97 % of the table, and 966 of them hold 88 % of the detail.

## Recoverability

There is no tool call id in the audit table. A step was paired with an audit row in this order, each audit row used once: the same `message_id`, action (`tool:NAME`, or the bare tool name for agentbus tools such as `remember`), rule, decision and `args_json`; then the same four fields without args. The pairing is therefore a heuristic, and the numbers say which rows needed the looser pair.

Detail fields in a step: `base`, `layer`, `facts`, `rulesVersion`, `rulesFiles`, `term` (all 16,172 steps) and `trace` (966 steps).

| Group of steps with a detail | Steps | Detail bytes | Of which trace bytes |
| --- | ---: | ---: | ---: |
| Audit row found, `trace_id` set, `gate_traces` row exists | 951 | 2,230,936,468 | 2,047,799,289 |
| Audit row found, no `trace_id`, the step had no trace | 14,677 | 97,247,977 | 0 |
| Audit row found by message, action, rule and decision only (args differ) | 375 | 4,544,587 | 1,766,956 |
| No audit row found | 169 | 2,025,482 | 787,358 |
| Audit row found, `trace_id` set but no `gate_traces` row | 0 | 0 | 0 |
| Audit row found, no `trace_id`, but the step had a trace | 0 | 0 | 0 |
| Total | 16,172 | 2,334,754,514 | 2,050,353,603 |

What the stored data covers:

- **Trace.** 962 of the 966 steps with a trace have a matching `gate_traces` row, and in all 962 the gunzipped row is byte-identical to the step's `detail.trace`. No `trace_id` points at a missing row (a prune clears `trace_id`, `gate-store.ts:137-145`).
- **Other fields.** For the 16,003 steps paired with an audit row, `facts`, `base` (decision and rule), `layer`, `rulesVersion` and `term` equal the audit columns `facts_json`, `base_decision`, `base_rule`, `layer`, `rules_version`, `action_term` in every one (0 mismatches). No paired audit row had these columns null.
- **rulesFiles.** In all 16,172 steps it equals `rules_versions.files_json` for that `rulesVersion` (compared as JSON with sorted keys). It is kept once per version, so it is recoverable for every step, with or without an audit pair.

Not recoverable, stated plainly:

- 4 steps have a trace that no `gate_traces` row was verified for. They sit among the 375 + 169 steps with no exact audit pair, and together their traces are under 2.6 MB (the upper bound is the trace bytes of those two groups, 2,554,314 B, of which 11 steps were in fact verified through the looser pair). They may well have a row that my pairing missed (the audit args differ from the step args); this was not shown either way.
- 169 steps have no audit row at all by my pairing (2.0 MB of detail). Their non-trace fields are not shown to exist elsewhere. They are mostly agentbus tool calls (`remember`, `recall`, `create_task`, `read_workflow`) whose audit args differ from the step args.
- Once these steps are stripped, any future prune of `gate_traces` (ADR 0153, 30 days or 200 MB) removes the only copy of the trace of the 951 + 11 steps above. That is the existing retention rule, not a new loss.
- The gate decision a step shows (`decision`, `rule`) stays in the step.

## The repair on the copy

The file was opened with `openDatabase(path)` (no repair), then `repairSteps` was called on that handle with the real code and a `vacuum` wrapper that only adds timing around `VACUUM`. Then the file was reopened with `openDatabase(path, {repair: true})`.

| Measure | Value |
| --- | --- |
| Open before the repair (schema already at 26, no migration) | 0.05 s |
| Strip, 16,172 steps in batches of 500 rowids | 8.2 s |
| VACUUM | 7.3 s |
| `wal_checkpoint(TRUNCATE)` and the flag write | 0.1 s |
| Repair total (the code's own figure) | 15.6 s |
| File and WAL before | 2,619,449,344 B and 0 B |
| WAL when the VACUUM started | 5,722,712 B |
| File and WAL when the VACUUM ended | 264,445,952 B and 265,995,472 B |
| File and WAL after the checkpoint | 264,445,952 B (252.2 MiB) and 4,152 B |
| `turn_steps` pages after | 48,214,016 B (46.0 MiB), from 2,401,718,272 B |
| Steps with a detail after | 0 |
| Rows stripped | 16,172 |

Extra disk needed at the worst moment (VACUUM just ended, before the checkpoint): the file and the WAL were each about 255 MiB, so about 0.5 GiB on disk against the 2.5 GiB file; the VACUUM itself needs free space for a rebuilt copy of the data it keeps (about 0.25 GiB here).

The log, as written by the repair (the first 100 batches covered old rows that carry no detail):

```
steps repair: stripping decision.detail from tool_call steps, 78199 steps, 2498.1 MB on disk
steps repair: batch 20, 0 steps stripped
steps repair: batch 40, 0 steps stripped
steps repair: batch 60, 0 steps stripped
steps repair: batch 80, 0 steps stripped
steps repair: batch 100, 0 steps stripped
steps repair: batch 120, 5192 steps stripped
steps repair: batch 140, 11245 steps stripped
steps repair: 16172 steps stripped, running VACUUM
steps repair: done in 15.6 s, 2498.1 MB before, 252.2 MB after
```

Reopen with `{repair: true}`: 0.05 s, no log line, file 264,445,952 B and WAL 4,152 B unchanged. The repair does nothing once the flag is `done`.

The 2498.1 MB in the log is MiB (the log helper prints binary megabytes under the label MB).

## Requests on the compacted copy

A server was started from a throwaway vitest test with `startStack` on the scratch copy, port 7799, `noAuth`, a fake `claude` binary path, no model, watchdog off. Client and server share one process and one event loop, so the client timer also sees any blocking by the server. The copy has 2,114 done, 45 failed, 1 claimed and 1 queued message; nothing was dispatched.

| Request | Status | Time | Bytes |
| --- | ---: | ---: | ---: |
| `GET /api/agents/builder`, first (cold) | 200 | 1489 ms | 1,834,380 |
| `GET /api/agents/builder`, second | 200 | 647 ms | 1,834,380 |
| `GET /api/agents/builder`, third | 200 | 590 ms | 1,834,380 |
| `GET /api/teams`, idle, two runs | 200 | 31 ms and 35 ms | 1,812 |
| `GET /api/teams` sent together with `/api/agents/builder` and `/api/agents/lead` | 200 | 532 ms | 1,812 |
| `GET /api/agents/builder` in that same batch | 200 | 964 ms | 1,834,380 |
| `GET /api/agents/lead` in that same batch | 200 | 965 ms | 192,584 |
| `GET /api/threads/task:t_9f3631a1/graph` (484 steps) | 200 | 10 ms | 381 |
| `GET /api/threads/task:t_d7347f27/graph` (483 steps) | 200 | 5 ms | 443 |
| `GET /api/threads/task:t_66457737/graph` (364 steps) | 200 | 6 ms | 442 |

Against the figures in the spec (before the repair: `/api/agents/builder` 370 MB in 28 s, `/api/teams` stalled 41 s, graph 1.3 s for 442 bytes):

- `/api/agents/builder` is down from 370 MB to 1.8 MB and from 28 s to 0.6 to 1.5 s. It is still a single synchronous read of the last 20 turns with every step, args and result in full; the bytes it sends are what pieces 3 to 6 remove (`stepCount` instead of `steps`).
- `/api/teams` is no longer stalled for tens of seconds, but while the agents requests run it still waited 532 ms against 31 ms idle, because the server reads synchronously on one event loop.
- The graph is 5 to 10 ms for threads of 364 to 484 steps.

Not measured: `GET /api/threads/:id/subagents` answered 400 for these thread ids with no further parameters, so it has no figure here. The figures are one run each on a warm cache; take them as orders of magnitude, not as a benchmark.
