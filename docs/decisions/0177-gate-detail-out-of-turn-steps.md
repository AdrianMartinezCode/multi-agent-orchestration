# 0177. The gate detail stays out of turn steps; step reads are bounded

- Status: accepted
- Date: 2026-12-24

## Context

The live database grew to 2.6 GB, and the table `turn_steps` took 2290 MB of it. 636 rows over 1 MB hold 1905 MB. The cause is `decision.detail` inside `tool_call` steps: ADR 0153 (2026-12-17) made every gate result carry a `detail` with the facts, the layers and the proof trace, and three writers copied the whole result into the step and into the live `tool_result` event. The traces alone are 1955 MB over 966 steps; 16,172 steps carry a detail and hold 97 percent of the table.

The readers paid for it. `GET /api/agents/builder` answered 370 MB in 28 s, `GET /api/teams` stalled 41 s behind it on the one event loop, and `GET /api/threads/:id/graph` took 1.3 s to answer 442 bytes, because the graph and subagents routes read every full step to find the few that start a subagent.

Nothing reads `detail` from a step. The audit table (facts, base answer, layer, rules version, action term) and `gate_traces` (the trace, gzipped) already hold it (ADR 0153).

## Decision

Tier T2: the change copies patterns already in the repo and adds no layer. Spec and figures: `docs/plan/slow-steps/SPEC.md` and `MEASURE.md`.

1. **A step keeps the decision and the rule, never the detail.** `StepDecision = { decision; rule; detail?: never }` and `stepDecision(result)` in `src/core/domain/gate.ts`. `tool_call.decision` in a stored step and `tool_result.decision` in a live event are `StepDecision`, so passing a whole `GateResult` is a compile error. `ToolOutcome.decision` stays `GateResult`: the audit needs the detail. The three writers (`gate-route.ts`, `mcp/server.ts`, `runners/native.ts`) call `stepDecision`.
2. **A repair migration strips the old rows, run only by `serve`, after it holds the database lock.** `src/adapters/sqlite/compact-steps.ts`, called through `SqliteStore.repairSteps`. `main/cli-main.ts` gives the context a `repair` hook only for `serve`, and `start` in `main/run.ts` calls it right after `lockDatabase` and before `recover()` and before the HTTP server listens. Opening the store (`openDatabase`) never repairs. It removes `$.decision.detail` from `tool_call` steps in batches of 500 rowids, each batch its own transaction, then runs `VACUUM` and `wal_checkpoint(TRUNCATE)` (in WAL mode the file shrinks only at the checkpoint), then marks itself done. The state is in its own `settings` row, `steps-repair` (absent, `vacuum-pending`, `done`), not in `user_version`, so a CLI open that bumps the version cannot skip it. A `VACUUM` that finds the database busy is logged as postponed, never throws, and the flag stays; the next serve start finishes it. Nothing runs once the flag is `done`.
   - **Why not on every open.** An old server may still be running when a CLI command opens the file. The strip and the `VACUUM` hold the write lock for seconds, longer than the 5 s `busy_timeout`, so the old server's writes would fail. `serve` owns the database (ADR 0099) only once it holds the pid lock, so that is the one place the repair is safe.
   - **Why after the lock, not in the store constructor.** A first version repaired while opening the store, before `serve` took the lock. A second `serve` started next to a running old one would then strip rows and hold the write lock for the `VACUUM`, the old server's writes would fail with `SQLITE_BUSY`, and the new process would set the flag to done and then exit with "another server is using this database"; the old server would go on writing steps with detail and no later start would strip them. The repair now runs after the lock, as `recover()` does, and a `serve` that fails on the lock touches nothing (`test/server-lock.test.ts`).
   - **Why a migration and not a CLI command.** It is applied by itself at the next start, with log lines, and nobody has to remember to run it. The batches mean an interrupted start keeps its progress.
3. **Reads are bounded.** `StepStore.subagentSteps(messageId)` returns only the steps that start a subagent (`Agent`, `Task`) or have a `parent`, in order; the graph and subagents routes use it. The agent details answer carries `stepCount` per turn instead of `steps`. The steps of one turn come from the new `GET /api/agents/:id/turns/:messageId/steps` (404 when the turn is not that agent's). The page loads them the first time a turn is opened and keeps them in state.
4. **A guard keeps it so.** Tests: `test/step-decision.test.ts` (type and live event), `test/step-size-guard.test.ts` (a deny with a 1 MB trace leaves a step row under 4 KB and agent details under 20 KB, with no `steps` key) and `test/compact-steps.test.ts` (the repair, the CLI open that leaves the rows alone, the file size on disk). A middleware in `app.ts` logs `slow request: METHOD path ms size` for any request over 1000 ms. It skips event streams, `/mcp/external` (where `watch_task` and `wait_seconds` wait on purpose) and `/external/notices`. The time is the handler time only, from when the handler starts to when it returns. A request that waits in line behind another request on the event loop is not timed for that wait, so the line can miss a request that was slow because another one blocked the loop. `startStack` does not pass its `warn` option to `createApp`, so the lines go to stderr.

## What is recoverable

Measured on a copy of the database (MEASURE.md), before the strip. Detail fields: `base`, `layer`, `facts`, `rulesVersion`, `rulesFiles`, `term` in all 16,172 steps, and `trace` in 966.

- 951 steps pair with an audit row whose `trace_id` points at a `gate_traces` row (2,231 MB of detail). 962 of the 966 traces have a matching `gate_traces` row, and in all 962 the gunzipped row is byte-identical to the step's trace.
- For the 16,003 steps paired with an audit row, `facts`, base decision and rule, `layer`, rules version and action term equal the audit columns in every one. `rulesFiles` equals `rules_versions.files_json` in all 16,172.
- **Not recoverable:** 4 steps have a trace for which no `gate_traces` row was verified (under 2.6 MB together at most), and 169 steps have no audit row by the pairing used (2.0 MB of detail, mostly agentbus tool calls whose audit args differ from the step args). There is no tool call id in the audit table, so the pairing is a heuristic; those rows may have a counterpart it missed.
- The traces now live under the ADR 0153 retention (30 days or 200 MB). A later prune of `gate_traces` removes the only copy of the trace of about 960 stripped steps. That is the existing rule, not a new loss.

## Consequences

- `VACUUM` rebuilds the file, so it needs free disk of about the size of the data it keeps (about 0.25 GB here; about 0.5 GB on disk at the worst moment, file plus WAL) and blocks `serve` from starting for the length of the repair: 15.6 s on the bench copy.
- A CLI command that opens the database after the upgrade does not repair. The old rows stay until `serve` starts and holds the lock. A `serve` that fails on the lock does not repair either, and the flag stays unset.
- A server that was stopped during the strip resumes on the next start; the batches already done stay done.
- New steps are small, so the table no longer grows with the proof trees. The agent page opens fast and loads a turn's steps when asked.
- `StepDecision` removes the field for good: a reader that wants the proof uses the audit row and `/api/gate/decisions/:id/trace`.
- Remaining limits. Agent details is still about 0.9 MB for builder: one synchronous read of the last 20 turns, so its cost is bounded by the turn count, not by the step size. Reads still run on the one event loop (the store is not asynchronous), and the slow-request warning times only the handler, so a request that waits behind another is not caught for its wait (see item 4).
- Amends [0045](0045-turn-steps-agent-details.md) (turn steps and the agent details answer: a tool step keeps decision and rule only, and the answer gives `stepCount` and loads steps per turn) and [0153](0153-gate-decision-traces.md) (the gate detail goes to the audit row and `gate_traces` only, and no longer to the step or the live event).

## Before and after

Before: from the live database, 2026-12-24. After: from a repaired copy of the bench database (`/home/amart/agentbus-bench/agents-2026-12-24.db`), at commit 18271f04, one run each, measured on the client side in the same process; read them as orders of magnitude.

| | Before | After |
|---|---|---|
| Database file | 2.62 GB | 264 MB (252.2 MiB) |
| `turn_steps` pages | 2290 MB | 46 MB |
| Steps with a detail | 16,172 | 0 |
| Repair in `serve`, after the lock | none | 15.6 s on the first measurement (strip 8.2 s, VACUUM 7.3 s), 73 s on a later run on a loaded machine; file 2.62 GB to 264 MB |
| `GET /api/agents/builder` | 370 MB in 28 s (live) | 0.94 MB, 2.1 s cold, 0.45 to 0.78 s warm (reviewer 0.49 MB in 0.8 s, debugger 0.56 MB in 0.36 s) |
| `GET /api/teams` | 41 s while builder ran | 16 to 41 ms idle, 63 ms in a concurrent batch of three agent requests (each of those three took about 2.3 s as the client saw it) |
| `GET /api/threads/:id/graph` | 1.3 s for 442 B | 12 to 20 ms (258 ms on a first call) |
| `GET /api/agents/:id/turns/:messageId/steps` | not there | 15 ms, 184 KB for a 484-step turn |
| `GET /api/threads/:id/subagents` with `?agent=&type=` | not measured | 7 to 67 ms |
