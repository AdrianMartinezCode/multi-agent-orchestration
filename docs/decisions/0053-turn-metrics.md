# 0053. Per-turn metrics: tokens, context, cost, time, memory and CPU

- Status: accepted
- Date: 2026-12-01

## Context

The human asked to see, for each agent instance, "system properties, like context size, memory, cpu". An instance is (agent, thread) ([0049](0049-instances-and-agent-kinds.md)); what runs is a turn. Claude Code's stream already reports per-reply token usage and, on its `result` line, per-model totals with the model's context window, the cost and the duration. The OpenAI-compatible client reports prompt and completion tokens. Memory and CPU exist only for Claude turns, which are child processes; native turns run inside the server.

## Decision

- **Metrics are per turn**, as `TurnMetrics`: `contextTokens` (input + cache read + cache write of the latest main reply), `contextWindow`, `inputTokens`, `cachedTokens`, `outputTokens`, `costUsd`, `durationMs`, and for Claude turns `peakRssBytes`, `rssBytes` and `cpuSeconds`. An instance's live view is its running turn.
- **Stored with the turn:** `turns.metrics_json` (schema v8, added by a column check like v6). Older turns have none.
- **Live:** `turn_metrics` events while a turn runs, at most one per second for a Claude turn. The server keeps the latest per running turn and drops it on `turn_finished`; `GET /api/agents/:id` returns them as `live`.
- **Claude tokens:** replies are counted once per reply id, subagent replies included; a subagent's reply does not set the context. The `result` totals over all models replace the sums when they arrive.
- **Context window from the source:** Claude's `modelUsage[model].contextWindow`, remembered per model by the server so later turns show it while they run; native models from an optional `context` per alias in `config/models.json`. Without one, tokens show alone.
- **Process numbers by sampling:** while a `claude` child runs, `ps -o rss=,time= -p <pid>` every 2 s (Linux and macOS). Commands the agent runs are its children and are not counted. Native turns report none.
- Cost is what the source reports; the OpenAI-compatible client reports none.

## Consequences

- The page can show how full each running instance's context is and what each turn cost, without new calls to anything.
- `ps` per running Claude turn every 2 s is cheap at the parallelism we run.
- Process numbers are the `claude` process only; a heavy build in Bash will not show in them.
