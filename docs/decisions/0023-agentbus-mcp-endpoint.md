# 0023. agentbus is an HTTP MCP endpoint in the server; Claude's sends commit with the turn

- Status: accepted
- Date: 2026-12-01

## Context

ADR 0003 and 0004 give every agent one set of bus tools through an **agentbus** MCP server. Claude Code loads MCP servers from `--mcp-config`; the docs show `"type": "http"` servers with `url` and `headers` (env vars expand in headers). A stdio server would be a separate process per Claude run, writing to SQLite next to the server process. Native turns commit their sends atomically with `complete` (ADR 0014), which is what makes a replayed turn safe.

## Decision

- **`POST /mcp` in the same Hono app**, MCP stateless streamable HTTP with `@modelcontextprotocol/sdk`: a fresh `Server` and `WebStandardStreamableHTTPServerTransport` per request, JSON responses, no MCP sessions. One writer stays one process; nothing starts per turn.
- **Auth by per-turn token only** (ADR 0021); the token picks the acting agent and the turn.
- **Two tools now: `send_message` and `remember`**, with the same specs, argument checks, gate rules and result texts as native tools (`runTool` in `src/act.ts` is shared). `read_inbox` is left out: each Claude turn gets its message as the prompt and nothing else is delivered to it while the turn runs. The other contract tools (`ask`, `reply`, `update_task`, `search_memory`, `load_skill`) wait for their iterations.
- **Allowed sends are held in the open turn** and enqueued by the runner with `commitTurn` (`src/commit.ts`, shared with native turns) in the same transaction as the turn record and `complete`. Closing a turn without commit drops them, so a failed or replayed Claude turn never duplicates a message.
- **`remember` writes at once**, tagged with the message id, exactly as native turns do (ADR 0014): a replay adds the note once.
- **Decisions are audited at once** (like hook decisions, ADR 0021) and emitted as `tool_result` events. The hook's pass-through for `mcp__agentbus__*` (`agentbus_tool/1`) is not recorded, so each send shows once, with its real rule (`can_message/2`).

## Consequences

- Native and Claude Code agents use the same bus tools under the same rules and commit guarantees.
- The server must be running for a Claude turn to talk to the bus; the runner checks agentbus is `connected` in Claude's `system/init` event (E3).
- Another MCP client, given a live turn token, could act as that agent for that turn. Tokens only travel to the Claude process through its environment.
