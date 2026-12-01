# 0020. `route` picks the runner; a Dispatcher in front of AgentRunners

- Status: accepted
- Date: 2026-12-01

## Context

Iteration 3 adds Claude Code as a second kind of agent. Until now `NativeRunner` claimed messages, ran turns and emitted the turn events itself. ADR 0004 names an `AgentRunner` interface with `start`, `deliver`, `stop` and `status`, and the architecture's agent definition already shows a `route: provider | claude-code` key.

## Decision

- **Frontmatter `route`**: `provider` (default) or `claude-code`; anything else is a config error. `model` is required for `provider` and optional for `claude-code` (passed to `claude --model` when set). `claude-code` requires `workspace`, a git repo path resolved from the project root (the folder that holds `agents/`). `bash` is a list of command prefixes for the gate (E1).
- **`AgentRunner` is trimmed to `deliver(message, agent): Promise<TurnResult>`.** The runner owns the message's next state (`complete` in its commit, or `release`/`fail`) and never throws. `start`, `stop` and `status` are added when a runner needs them; agent state already comes from live events (ADR 0017).
- **A `Dispatcher`** claims the next message, emits `turn_started`, reads the agent's spec to find its route, calls that route's runner, and emits `turn_finished`. An unknown agent and a route with no runner fail the message; a broken `agent.md` releases it (it may be fixed before the retry), as before.
- **Turns still run one at a time.** A long Claude Code turn holds up the other agents. Parallel runners wait for a real need.

## Consequences

- Native turns behave exactly as before; their tests run unchanged behind the dispatcher.
- A new runner kind is one class and one entry in the dispatcher's `runners` map.
- One-at-a-time turns keep the single-writer reasoning simple but will feel slow once Claude Code turns take minutes.
