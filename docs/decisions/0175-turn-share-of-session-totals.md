# 0175. A Claude turn stores its own share of the session's running totals

- Status: accepted
- Date: 2026-12-24
- Amends: [0053](0053-turn-metrics.md), [0068](0068-agent-sdk-runner.md)

## Context

A Claude turn's metrics came from its result line: `total_cost_usd` for the cost and `modelUsage` for the tokens. The SDK's types (`sdk.d.ts`, `SDKResultSuccess`) say both are running totals with one lifecycle: "a resumed or forked session continues from the total its transcript saved (so the first result already carries the earlier turns; maxBudgetUsd counts only the spend since this query() call started or last /clear), and a mid-session /clear resets the running total. Crash/startup-error results may carry zeroed values." Every turn after the first resumes its thread's session, so each turn stored everything spent in the session so far. Every reader adds turns up: task costs and budgets, subtask roll-ups, scorecards, eval run costs, thread stats and the metrics page. On the live database (2026-12-24) the per-turn sum was $1226 against $949 taken as the highest per thread and agent. `durationMs` is per query, and the result's `usage` is per turn but only counts the main loop.

## Decision

The `sessions` row keeps the running totals (`totals_json`: session id, cost, input, cached and output tokens) of its session's last committed turn. A turn reads them when it starts, and stores its result minus them. They are not subtracted (the result counts as all this turn's) when the result names a different session or any total fell: a new session, a `/clear`, a zeroed crash result. So a stored share is never negative. The totals are saved only when the turn commits. A failed turn's spend is then counted in the session's next committed turn, not lost. The ADR 0079 wrap-up query resumes the same session in the same turn: its result also carries the first query's spend, and the baseline taken at the turn's start covers both. Both runners share `TurnStream`, so the CLI runner (`claude -p --resume`, the same Claude Code core) gets the same treatment.

`maxBudgetUsd` counts only the spend of its own `query()` call, so the soft and wrap-up limits (ADR 0079) were right. The task's `budgetLeft` was wrong, because it came from the inflated stored costs, so resumed tasks ran out early. With shares stored, it reflects the real spend.

The column is added by column check, like ADR 0153's audit columns, so no schema version is used.

## Consequences

- Rows stored before this change keep their running totals. Sums over them overstate history; the highest value per session approximates the real spend.
- The first turn after this change in an existing session has no baseline saved, so it stores the session's running total once more. Later turns store their share.
- Live metrics during a turn still sum the turn's own replies until the result arrives.
