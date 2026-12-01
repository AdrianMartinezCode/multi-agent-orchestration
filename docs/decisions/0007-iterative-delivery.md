# 0007. Iterative delivery, starting with the CLI-only iteration 1

- Status: accepted
- Date: 2026-12-01

## Context

The target architecture is large (UI, event sources, Claude Code workers, Prolog, provider failover, custom models). Building it at once risks never having anything working.

## Decision

Deliver in iterations, each working and tested before the next:

1. Two native agents, durable SQLite queue, TS gate, CLI (`send`, `run [--once]`, `log`). No server, no UI.
2. HTTP server, SSE page, startup token.
3. Claude Code runner, agentbus MCP, `PreToolUse` gate hook.
4. Gate moves to Prolog.
5. Outside events, hop and turn limits, approvals, lease renewal.

A deferred list (stacked providers, custom models, pty, A2A gateway, step-level resume, embeddings, skills, `events.yaml`) stays out until a real need appears.

## Consequences

- Something runnable early; each step has a clear test.
- Some iteration 1 code will be reshaped later; interfaces (`Store`, gate, `Envelope`) are designed now to limit that.
- Scope creep is checked against the deferred list.
