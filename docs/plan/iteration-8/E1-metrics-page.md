# E1. Metrics on the page

Status: planned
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

- [ ] Model test: metrics follow events per message and clear on finish.
- [ ] Component tests: the card bar and line from live metrics, the turn summary from stored metrics, and nothing when metrics are absent (old turns, native without a window).

## ADRs to write

- None expected (display of E0's data). Note any choice in As built.
