# 0003. A2A-shaped messages; MCP for tools and for Claude Code

- Status: accepted
- Date: 2026-12-01

## Context

Two standards exist: A2A (agent to agent: Agent Cards, tasks, messages, artifacts) and MCP (agent to tools). Neither is a durable queue. Claude Code supports MCP natively but not A2A.

## Decision

- Internally, messages stay on our SQLite bus, but the `Envelope` follows A2A's shapes: role and parts, A2A task states (submitted, working, input-required, completed, failed, canceled), artifacts as outputs. In-process agents do not talk over HTTP.
- MCP is the tool interface. Claude Code reaches the bus through our **agentbus** MCP server (`send_message`, `read_inbox`, ...).
- A2A Agent Cards and an A2A gateway are deferred.

## Consequences

- Interop with outside A2A agents later is a gateway, not a redesign.
- Any ecosystem MCP server can be plugged in as a tool.
- We must keep the `Envelope` close to A2A shapes even before we use A2A.
