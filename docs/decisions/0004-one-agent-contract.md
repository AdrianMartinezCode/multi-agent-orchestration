# 0004. One agent contract

- Status: accepted; the generated `CLAUDE.md` is superseded by [0026](0026-claude-system-prompt-flag.md)
- Date: 2026-12-01

## Context

Native agents and Claude Code agents run very differently, but messaging, memory, rules and lifecycle should not care which one is running.

## Decision

Every agent meets one contract:

- **Folder layout:** `agent.md` (frontmatter config + system prompt), `memory/`, `rules/`, `knowledge/`, `skills/`, `events.yaml`. For Claude Code, `CLAUDE.md` is generated from `agent.md`.
- **agentbus MCP:** the single set of bus tools (`read_inbox`, `send_message`, `ask`, `reply`, `update_task`, `remember`, `search_memory`, `load_skill`).
- **`/gate`:** every action (send, tool call, Bash, edit, route) is checked by `gate { agent, action, args } -> { decision: allow | deny | ask, rule }`. Iteration 1 implements it as a TypeScript function with the same shape.
- **`AgentRunner`:** `start`, `deliver`, `stop`, `status`. Implementations: `NativeRunner`, `ClaudeCodeRunner`, later possibly an A2A remote runner.

## Consequences

- New agent kinds plug in by implementing `AgentRunner`.
- One place to evaluate rules, so every decision is explainable.
- Iteration 1 only implements a subset (folder with `agent.md` + `memory/`, two tools, TS gate), but must keep these shapes.
