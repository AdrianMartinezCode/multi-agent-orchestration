# Iteration 8 plan: instance metrics and questions to the human

Status: built (2026-12-02). Requirements from the human after testing iteration 7. Checklist run in [E4](E4-checklist.md#as-built); the page items and the native agent wait for the human's browser and a working model provider.

Test: **each running or finished turn shows its context use, tokens, cost, time, memory and CPU; an agent asks the human a question with options, the page shows it under "Needs you", and the chosen answer reaches the agent in the same thread.**

## Requirements (from the human)

1. "On each agent instance, show system properties, like context size, memory, cpu maybe, etc."
2. "Interactive asks with claude does not work properly" (thread `t-d1de49fd`). Asked to "ask me something interactively with some options", and "can you ask me to approve something interactively", coder answered that it has no such tool and could only ask in text.

## What we found

- **Questions:** Claude Code's question tool (`AskUserQuestion`) is not in the tool list of a headless `claude -p` run, which is checked in the init line. Our agents therefore have no way to ask. Approvals only start when a gate rule says `ask`; an agent cannot request one. Native agents have no such tool either. So this needs a tool of our own, not a fix.
- **Metrics:**
  - Claude's stream has each reply's token usage (`input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`, `output_tokens`). The `result` line adds `modelUsage[model].contextWindow`, `total_cost_usd`, `duration_ms` and `num_turns`. The context in use after a reply is the sum of its input tokens.
  - The OpenAI-compatible client already reads `usage` (prompt and completion tokens).
  - Memory and CPU exist only for Claude turns, which are child processes. Native turns run inside the server process.

## Epics

| # | Epic | Owns | Depends on |
| --- | --- | --- | --- |
| E0 | [Turn metrics](E0-turn-metrics.md) | per-turn metrics from the Claude stream and the native client, process sampling for Claude children, stored with the turn, live `turn_metrics` events | none |
| E1 | [Metrics on the page](E1-metrics-page.md) | context bar and numbers on running instances (cards, instances table), per-turn metrics in the details panel | E0 |
| E2 | [Questions to the human](E2-questions.md) | `ask_human` agentbus and native tool, `questions` table, gate rule, API and CLI to answer, the answer as a message in the thread | none |
| E3 | [Questions on the page](E3-questions-page.md) | questions under "Needs you" with option buttons and free text, the card says "needs you" | E2 |
| E4 | [Checklist and close](E4-checklist.md) | manual checklist, iteration close | all |

```
E0 ── E1 ──┐
E2 ── E3 ──┴── E4
```

## Iteration checklist

1. [x] `pnpm check` passes.
2. [ ] A running Claude turn shows on its card and in the agent's instances: context used out of the window (for example `19.8k / 1M`), tokens so far, memory (RSS) and CPU of its `claude` process. Both update while it runs.
3. [ ] A finished turn shows in the details panel: context at the end, input, cached and output tokens, cost, duration, peak memory and CPU time (Claude), or tokens and duration (native).
4. [ ] Asked to "ask me something with options", a Claude agent calls `ask_human`. The question shows under "Needs you" with one button per option, and the card says "needs you". Choosing one sends the answer to the agent in the same thread, and it goes on from there.
5. [ ] The same works for a native agent, and from the CLI (`pnpm cli questions`, `pnpm cli answer <id> "<text>"`).
6. [ ] Asked to "ask me to approve something", the agent asks with Approve and Reject options. This grants nothing: the gate still decides every action.

## Cross-cutting decisions made in this plan

Each needs an ADR in the epic that first implements it.

1. **Metrics are per turn, stored with the turn.**
   - `turns` gains `metrics_json` (schema v8): context tokens at the end and the context window, input, cached and output tokens, cost (when known), duration, peak RSS and CPU seconds (Claude only).
   - Live `turn_metrics` events carry the same fields while a turn runs. The "instance" view is the running turn of that (agent, thread).
   - (ADR in E0.)
2. **Process numbers come from sampling the child.**
   - Every 2 s, while a `claude` child runs, the runner reads its RSS and CPU time with `ps -o rss=,time= -p <pid>`, which works on Linux and macOS. It keeps the peak RSS and the last CPU time.
   - Commands the agent runs (Bash children) are not counted.
   - Native turns report no memory or CPU of their own, because they share the server process.
   - (ADR in E0.)
3. **The context window comes from the source.**
   - Claude: `modelUsage[model].contextWindow` from the `result` line. The first turn shows tokens only until a result has given the window, and later turns reuse it.
   - Native: an optional `context` per alias in `config/models.json`, otherwise tokens only.
   - (ADR in E0.)
4. **Questions are a tool, not Claude's `AskUserQuestion`.**
   - The agentbus tool, and the same tool for native agents, is `ask_human(question, options?, multiple?)`. It stores a pending question and returns "asked (question `<id>`); end your turn, the answer arrives as a message".
   - The human answers with an option or free text, from the page, the API or the CLI. The answer becomes a message from `human` to the agent in the same thread, with `cause` set to the asking message, like approval wake-ups (ADR 0037).
   - Questions are allowed for every agent by `ask_allowed/1`, and in tainted threads too: asking grants nothing.
   - A question that is not answered stays pending; there is no timeout.
   - (ADR in E2.)
5. **A question is not an approval.** Answering "Approve" to a question is information for the agent. Only gate rules and approval grants (ADR 0037) let an action through. The system prompt says so.

## Out of scope

Answering inside the same turn (the agent ends its turn and gets the answer as a new message, so nothing holds a process open while the human thinks), GPU and disk metrics, metrics for the server process as a whole, cost for free OpenRouter models (shown as 0), history charts.

## After the iteration

Human feedback on 2026-12-02, built the same day: questions answered from their row in the chat, and a per-thread **metrics** button with instance totals that show while idle (ADR [0057](../../decisions/0057-questions-in-chat-thread-metrics.md)). The page did not subscribe to the new live events at first, found with the headless browser check (ADR [0056](../../decisions/0056-browser-check.md)) and fixed.
