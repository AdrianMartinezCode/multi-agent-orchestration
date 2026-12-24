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
2. **A repair migration strips the old rows, run only by `serve`.** `src/adapters/sqlite/compact-steps.ts`, called through `openDatabase(path, { repair: true })`; only the serve path sets `repair`. It removes `$.decision.detail` from `tool_call` steps in batches of 500 rowids, each batch its own transaction, then runs `VACUUM` and `wal_checkpoint(TRUNCATE)` (in WAL mode the file shrinks only at the checkpoint), then marks itself done. The state is in its own `settings` row, `steps-repair` (absent, `vacuum-pending`, `done`), not in `user_version`, so a CLI open that bumps the version cannot skip it. A `VACUUM` that finds the database busy is logged as postponed, never throws, and the flag stays; the next serve start finishes it. Nothing runs once the flag is `done`.
   - **Why not on every open.** An old server may still be running when a CLI command opens the file. The strip and the `VACUUM` hold the write lock for seconds, longer than the 5 s `busy_timeout`, so the old server's writes would fail. `serve` already owns the database (ADR 0099), so it is the one place the repair is safe.
   - **Why a migration and not a CLI command.** It is applied by itself at the next start, with log lines, and nobody has to remember to run it. The batches mean an interrupted start keeps its progress.
3. **Reads are bounded.** `StepStore.subagentSteps(messageId)` returns only the steps that start a subagent (`Agent`, `Task`) or have a `parent`, in order; the graph and subagents routes use it. The agent details answer carries `stepCount` per turn instead of `steps`. The steps of one turn come from the new `GET /api/agents/:id/turns/:messageId/steps` (404 when the turn is not that agent's). The page loads them the first time a turn is opened and keeps them in state.
4. **A guard keeps it so.** Tests: `test/step-decision.test.ts` (type and live event), `test/step-size-guard.test.ts` (a deny with a 1 MB trace leaves a step row under 4 KB and agent details under 20 KB, with no `steps` key) and `test/compact-steps.test.ts` (the repair, the CLI open that leaves the rows alone, the file size on disk). A middleware in `app.ts` logs `slow request: METHOD path ms size` for any request over 1000 ms. It skips event streams, `/mcp/external` (where `watch_task` and `wait_seconds` wait on purpose) and `/external/notices`. The time is the handler time on one event loop, so a request that was held up because another request blocked the loop is logged too; the line says a route was slow, not that the route is the cause.

## What is recoverable

Measured on a copy of the database (MEASURE.md), before the strip. Detail fields: `base`, `layer`, `facts`, `rulesVersion`, `rulesFiles`, `term` in all 16,172 steps, and `trace` in 966.

- 951 steps pair with an audit row whose `trace_id` points at a `gate_traces` row (2,231 MB of detail). 962 of the 966 traces have a matching `gate_traces` row, and in all 962 the gunzipped row is byte-identical to the step's trace.
- For the 16,003 steps paired with an audit row, `facts`, base decision and rule, `layer`, rules version and action term equal the audit columns in every one. `rulesFiles` equals `rules_versions.files_json` in all 16,172.
- **Not recoverable:** 4 steps have a trace for which no `gate_traces` row was verified (under 2.6 MB together at most), and 169 steps have no audit row by the pairing used (2.0 MB of detail, mostly agentbus tool calls whose audit args differ from the step args). There is no tool call id in the audit table, so the pairing is a heuristic; those rows may have a counterpart it missed.
- The traces now live under the ADR 0153 retention (30 days or 200 MB). A later prune of `gate_traces` removes the only copy of the trace of about 960 stripped steps. That is the existing rule, not a new loss.

## Consequences

- `VACUUM` rebuilds the file, so it needs free disk of about the size of the data it keeps (about 0.25 GB here; about 0.5 GB on disk at the worst moment, file plus WAL) and blocks `serve` from starting for the length of the repair: 15.6 s on the bench copy.
- A CLI command that opens the database after the upgrade does not repair. The old rows stay until `serve` starts.
- A server that was stopped during the strip resumes on the next start; the batches already done stay done.
- New steps are small, so the table no longer grows with the proof trees. The agent page opens fast and loads a turn's steps when asked.
- `StepDecision` removes the field for good: a reader that wants the proof uses the audit row and `/api/gate/decisions/:id/trace`.
- Not done here: a non-synchronous store. Reads still run on the event loop; they are now small. `GET /api/teams` was 532 ms next to two agent reads against 31 ms idle, before the step loading was contracted.
- Amends [0045](0045-turn-steps-agent-details.md) (turn steps and the agent details answer: a tool step keeps decision and rule only, and the answer gives `stepCount` and loads steps per turn) and [0153](0153-gate-decision-traces.md) (the gate detail goes to the audit row and `gate_traces` only, and no longer to the step or the live event).

## Before and after

Before: from the live database, 2026-12-24. After: from MEASURE.md, on a copy of `/home/amart/agentbus-bench/agents-2026-12-24.db`, one run each on a warm cache; read them as orders of magnitude.

| | Before | After |
|---|---|---|
| Database file | 2.62 GB | 264 MB (252.2 MiB) |
| `turn_steps` pages | 2290 MB | 46 MB |
| Steps with a detail | 16,172 | 0 |
| Repair on `serve` start | none | 15.6 s (strip 8.2 s, VACUUM 7.3 s) |
| `GET /api/agents/builder` | 370 MB in 28 s | AFTER_AGENT_DETAILS_FIGURE |
| `GET /api/teams` while agents are read | stalled 41 s | 532 ms next to two agent reads, 31 ms idle (before the per-turn loading; see the line above) |
| `GET /api/threads/:id/graph` | 1.3 s for 442 bytes | 5 to 10 ms for 364 to 484 steps |

`GET /api/threads/:id/subagents` was not measured (it answered 400 for the ids tried).
