# 0078. Claude agents' subagents and commands run in the foreground

- Status: accepted
- Date: 2026-12-08

## Context

Claude agents were told in their prompt not to run subagents in the background ([0048](0048-claude-subagents.md), [0069](0069-agent-owned-subagents-researcher.md)): a background subagent keeps running after the lead's turn ends, outside the turn's gate and budget, and its result never reaches the lead. Only the model enforced it. In the first real run of the reshaped researcher (task `t_52a1ba07`), the lead found its `research-worker` calls started in the background unless it passed `run_in_background: false`, tried `Monitor` and `SendMessage` to follow them (both denied by the gate), and saved that as a memory note.

Claude Code has a switch for this: `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` turns off background tasks, including the `run_in_background` parameter of the Agent and Bash tools. The SDK's `AgentDefinition` also has `background`.

## Decision

- **`claudeEnv` sets `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`** for every Claude agent, with either runner.
- **The SDK runner gives each of the agent's own subagents `background: false`.**
- The prompts say subagents run in the foreground instead of asking the model not to background them. The researcher's memory note about it is removed.

## Consequences

- A lead always waits for its workers; their work stays inside the turn, its gate and its budget.
- Checked with one real `query()` (haiku, $0.005): with the variable set, the Agent tool had no `run_in_background` parameter and the subagent's result came back in the same turn.
- Nothing can run in the background in a Claude agent's turn, Bash commands included; none needs to today.
