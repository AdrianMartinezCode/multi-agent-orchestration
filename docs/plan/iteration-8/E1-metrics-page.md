# E1. Metrics on the page

Status: done
Depends on: E0
Read first: [ADR 0045](../../decisions/0045-turn-steps-agent-details.md), [0050](../../decisions/0050-parallel-turns.md), `web/src/model.ts`, `web/src/components/AgentBoard.tsx`, `web/src/components/Instances.tsx`, `web/src/components/AgentDetails.tsx`

## Goal

The human sees how full each running instance's context is and what it costs, without opening anything.

## Scope

- **Model:** `turn_metrics` events are kept per running message id and dropped on `turn_finished`.
- **Card:** for each running turn, a thin context bar (used / window) and one line, `19.8k / 1M ctx · 120 MB · 3.1 s CPU`. Two running instances show two lines, each labelled with its thread.
- **Details:**
  - the instances table gains context, tokens, memory and CPU for running instances;
  - each turn in "Loop: last turns" shows its stored metrics in the summary line (context, tokens, cost, time) and the rest when opened.
- **Formatting helpers** (`12.3k`, `1M`, `120 MB`, `$0.15`) with unit tests.

## Acceptance

- [x] Model test: metrics follow events per message and clear on finish.
- [x] Component tests: the card bar and line from live metrics, the turn summary from stored metrics, and nothing when metrics are absent (old turns, native without a window).

## ADRs to write

- None expected (display of E0's data). Note any choice in As built.

## As built

- `web/src/metrics.ts` (formatting, live/summary/full views), `LiveMetrics` on the card (a native `<meter>` for the context share, as Biome's a11y lint asks), `RunningRow` in a "Running now" table in the details for every agent, not only instantiated ones: static agents run turns too.
- The model keeps `metrics` per message id from `turn_metrics` and drops it on `turn_finished`; `liveUse(state, agent)` gives the card and the details their rows. The details prefer these live rows and fall back to the server's `live` after a reload.
- A turn's summary line adds `context · tokens · cost · time`; opened, a small table lists every field. Turns without metrics show none.
- Real check (`pnpm cli serve` on a scratch DB, a Claude turn reading three files): `GET /api/agents/coder` `live` went 19.7k → 20.5k context, 216 → 237 MB, 0.68 → 1.19 s CPU every 2 s, and was empty once the turn finished; the stored turn had context, window 1M, cost and peak memory. The CPU first read 0 with `ps`, fixed by ADR [0054](../../decisions/0054-cpu-time-from-proc.md). The first turn after a server start shows tokens without a window until a result line gives it (README decision 3).
