# E2. agentbus MCP endpoint

Status: done
Depends on: E1
Read first: [architecture.md § Agent contract, § Messaging](../../architecture.md#agent-contract), ADR [0003](../../decisions/0003-a2a-messages-mcp-tools.md), [0014](../../decisions/0014-atomic-turn-commit.md); Claude Code docs: [mcp](https://code.claude.com/docs/en/mcp.md) (`--mcp-config`, `"type": "http"`, tool names `mcp__<server>__<tool>`)

## Goal

A Claude Code agent can message other agents and write memory with the same two tools native agents have, under the same gate, with the same commit guarantees.

## Scope

- Dependency: `@modelcontextprotocol/sdk`.
- `src/agentbus/`: an MCP server exposing `send_message { to, body }` and `remember { note }`, with the same descriptions and argument checks as `src/tools.ts` (reuse `TOOL_SPECS` and `toAction`).
- `POST /mcp` in the Hono app: stateless streamable HTTP (a fresh transport per request, JSON responses, no sessions). Auth like `/gate`: a live turn token only.
- On a tool call, the handler takes the agent and message from the token, runs the gate (`can_message/2`, `remember_own/1`), audits the decision, emits `tool_result`, and:
  - allow `send_message`: adds the envelope to the turn's buffer in the `TurnRegistry` and answers "queued; delivered when your turn ends";
  - allow `remember`: adds the note to the buffer;
  - deny: answers the decision text (`denied by can_message`), like native tools.
- `TurnRegistry.commit(token, output)`: one store transaction that enqueues the buffered messages (thread and hops from the turn's message, as `runTurn` does), appends buffered notes with the message-id tag, saves the turn, completes the message; then emits `message_queued` for each. Shares the commit code with `runTurn` instead of copying it.
- A turn closed without commit drops its buffer.

## Acceptance

- [x] An MCP client test (the SDK's client against `app.request`, or raw JSON-RPC) lists the two tools and calls them.
- [x] Allowed `send_message` is not in the store until `commit`; after `commit` it is, with the right thread, `from`, `hops + 1`, and a `message_queued` event.
- [x] Denied `send_message` returns `denied by can_message`, is audited, and is never enqueued.
- [x] Closing a turn without commit enqueues nothing.
- [x] Wrong or closed token → 401.

## ADRs to write

- agentbus as an HTTP MCP endpoint in the server process; two tools now, `read_inbox` left out (README decision 7). → [ADR 0023](../../decisions/0023-agentbus-mcp-endpoint.md)
- Claude's sends are buffered and committed with the turn (README decision 8). → [ADR 0023](../../decisions/0023-agentbus-mcp-endpoint.md)

## As built

- Files: `src/agentbus/server.ts` (`handleAgentbus`), `src/act.ts` (`runTool`, `Outgoing`, moved from `turn.ts`), `src/commit.ts` (`commitTurn`, moved from `turn.ts`); `OpenTurn` gains `outgoing` and `toolCalls`.
- `@modelcontextprotocol/sdk` 1.32. Stateless mode is the transport without a `sessionIdGenerator`.
- There is no `TurnRegistry.commit`: the registry stays a token map, and the runner calls `commitTurn` with the turn's `outgoing` and `toolCalls`, then `close`.
- `remember` writes immediately with the message-id tag (as native turns do) instead of being buffered.
- `/gate` does not audit or emit the `agentbus_tool/1` pass-through.
- A malformed call returns `isError: true`; a denied call is a normal result with the decision text, as for native tools.
- Tests: `test/agentbus.test.ts` (8), using the SDK's own client over `app.request`. 137 passing.

## Out of scope

The other agentbus tools, using agentbus from native agents (they keep calling the tools in-process), MCP resources or prompts.
