# E0. Turn metrics

Status: planned
Depends on: none
Read first: [README decisions 1–3](README.md), ADR [0026](../../decisions/0026-claude-system-prompt-flag.md), [0045](../../decisions/0045-turn-steps-agent-details.md), [0050](../../decisions/0050-parallel-turns.md), `src/claude/stream.ts`, `src/claude/runner.ts`, `src/claude/process.ts`, `src/turn.ts`, `src/openai-model.ts`, `src/commit.ts`

## Goal

Every turn knows how much context, tokens, money, time, memory and CPU it used, while it runs and after.

## Scope

- **Stream parser:**
  - each main reply's `usage`, giving context tokens (input + cache read + cache creation) and output tokens;
  - from `result`: `usage`, `total_cost_usd`, `duration_ms`, and `modelUsage[*].contextWindow`.
- **Process sampling:** `runProcess` exposes the child's pid. A sampler runs `ps -o rss=,time= -p <pid>` every 2 s and stops when the child exits.
- **`TurnMetrics` type and storage:** `metrics_json` on `turns` (schema v8, column check like ADR 0043), written in `commitTurn`.
- **Native turns:** tokens from the model's usage per call, context = the last call's prompt tokens, duration from start to commit, and the optional `context` alias field in `config/models.json`.
- **Live events:** `turn_metrics` (agent, messageId, metrics so far), sent after each reply and each sample, at most one per second per turn.
- **API:** `GET /api/agents/:id` turns gain `metrics`; instances gain the running turn's latest metrics, which the server keeps from events.

## Acceptance

- [ ] Parser tests with the recorded usage and result shapes.
- [ ] Runner test with the fake CLI (extended to print usage and sleep): `turn_metrics` events arrive, and the stored metrics hold context, tokens, cost, duration and a peak RSS above 0.
- [ ] Native test: the fake model's usage gives tokens and context; no RSS or CPU.
- [ ] Migration test: a v7 database gains the column, and old turns have no metrics.

## ADRs to write

- Per-turn metrics, sampling the child, the context window from the source (README decisions 1–3).
