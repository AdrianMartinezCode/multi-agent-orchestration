# 0082. `agent.ts`: an agent's own tools, in code

- Status: accepted (its fallback for Claude agents with a broken `agent.ts` is amended by [0084](0084-agent-code-hooks-runner.md))
- Date: 2026-12-08

## Context

Phase 2 of [docs/research/agent-packages](../research/agent-packages/README.md). Every native agent gets the same tools (`send_message`, `remember`, `ask_human`, the task tools, `src/tools.ts`), and Claude agents get the same ones through agentbus. An agent that needs one more capability (read a ticket, query a local service, look something up in its own data) needs a change to `src/` that every agent shares, or an MCP server that the gate cannot see into. Agents are folders re-read every turn ([0011](0011-agent-frontmatter-parsing.md)); code in the folder should follow the same rule.

## Decision

- **An optional `agents/<id>/agent.ts`** default-exports `defineAgent({ tools: [...] })` from `src/agent-code.ts`. A tool is `{ name, description, parameters, risky?, run(args, ctx) }`: `parameters` is a JSON Schema object, `run` returns text (other values are sent as JSON), `ctx` is `{ agent, thread, messageId, dir }`.
- **Loaded fresh**: imported with `?v=<mtime>-<size>` so an edit applies on the next turn, like `agent.md`. Only `agent.ts` itself reloads; modules it imports stay cached until restart. A file that does not load or a bad tool (name not `[a-z][a-z0-9_]*`, a name of a built-in tool, a duplicate, no description, `parameters` not an object schema, `run` not a function) is an `AgentConfigError` for `agent.ts`. It fails a native agent's turn; a Claude agent keeps the built-in agentbus tools (so it can still send and finish) and loses its code tools until the file is fixed.
- **Offered to both kinds of agent**: native turns add the tools to the model's tool list; Claude agents see them on agentbus (`mcp__agentbus__<name>`), so no new MCP server and no new runner code.
- **Gated like everything else**: a call is the action `custom_tool` (term `custom_tool(Name, Input)`, `Input` the arguments as JSON, so a grant covers that exact call). Facts `own_tool(Agent, Name)` and `risky_tool(Agent, Name)` come from the agent's tools. `rules/gate.pl` allows an agent's own tools (`own_tool/2`) and denies any other; a `risky: true` tool asks in a tainted thread (`tainted_thread/1`), like Bash and edits.
- **Runs at once, not at commit**: unlike sends, which are held until the turn commits ([0014](0014-atomic-turn-commit.md)), a tool's effect happens when it runs, so a retried turn can run it again. Tools should read, or be safe to repeat; mark the ones that change things outside `risky`. A throw becomes `error: <message>` for the model; the turn goes on.
- **Trust**: `agent.ts` runs in the server process with its permissions, like `src/`. It is reviewed and versioned with the repo. Agents' edits are limited to their worktrees (`edit_in_workspace/2`), never the live `agents/` folder.

## Consequences

- An agent gains a capability with one file and no change to `src/` or `gate.pl`.
- The page's definition panel does not list an agent's code tools yet; its calls show as steps like any tool call.
- Hooks, context layers and an agent's own runner (phase 4) extend the same `defineAgent` object.
