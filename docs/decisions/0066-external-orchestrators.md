# 0066. Outside Claude sessions reach agents through `/mcp/external` with a lasting token

- Status: accepted
- Date: 2026-12-06

## Context

[ADR 0063](0063-standalone-agents-and-external-orchestrators.md) makes outside Claude sessions (terminal, desktop) orchestrators: they hand agents tasks and follow them, and never host them. agentbus ([0023](0023-agentbus-mcp-endpoint.md)) answers only Claude turns the server started, with a per-turn token ([0021](0021-gate-hook-turn-tokens.md)) that dies with the turn. The page token ([0018](0018-hono-server-token-cookie.md)) changes on every start and grants everything the human can do. An outside session needs a credential that survives restarts, names who is calling, and grants only task tools, so the gate can tell callers apart.

## Decision

- **Named outside callers.** `pnpm cli external add <name>` creates `external:<name>` (lowercase letters, digits and `-`, up to 32) and prints its token once, with the `claude mcp add` command that uses it. Only the token's sha256 is stored, in an `externals` table (schema v10) with `created_at` and `last_seen_at`. `external list` and `external remove <name>` manage them; removing one makes its token fail at once.
- **One endpoint, `/mcp/external`**, an MCP server over stateless streamable HTTP like agentbus, on the same local-only server (Host and Origin checks still apply). It checks `Authorization: Bearer <token>` itself, not the page token, and acts as `external:<name>`.
- **Six tools**:
  - `list_agents`: each agent's id, name, `description:` (a new optional frontmatter key) and whether it accepts tasks from this caller.
  - `create_task(agent, input, wait_seconds?)`: the gate's `create_task` decision for `external:<name>` (audited under that name); on allow, the task is created as in [0065](0065-tasks-on-the-queue.md), from the caller, with no reply thread. With `wait_seconds` (max 30), it waits for a final state and returns the result too.
  - `get_task(task_id)`: state, result or error, cost, and the last 20 events.
  - `watch_task(task_id, after_seq?, wait_seconds?)`: milestone events after the cursor, waiting up to `wait_seconds` (default 20, max 30) for one; returns them, the next cursor and the state. Milestones are `task.state`, `subagent.started`, `subagent.done` and `run.done`; tool calls and run starts are skipped, but the cursor moves past them.
  - `reply_task(task_id, message)` and `cancel_task(task_id)`: same checks and gate actions as for agents. A cancel also stops the running turn.
- **A caller sees its own work.** An outside caller may read tasks it created and tasks under them (the parent chain reaches one it created); it replies to and cancels only tasks it created itself.
- **Questions reach it as data.** `update_task(input-required, question)` stores the question in that `task.state` event; `get_task` returns it as `question` while the task waits.
- **Waiting polls the store** every 250 ms; task events are stored, not pushed in-process, so this needs nothing new and works across processes.
- **The `orchestrate` skill** in `plugin/skills/orchestrate/SKILL.md` teaches a Claude Code session the pattern: list agents, create the task, keep working, follow with `watch_task` or check `get_task` later, answer questions with `reply_task`. Packaging it as a plugin comes with the live monitor (iteration 11, E6).

## Consequences

- Any MCP client on this machine with the token can use agents; the gate sees and audits it as `external:<name>`, and agents choose whether to accept it (`accepts_tasks_from: [external:<name>]` or `*`).
- Tokens survive restarts, so a terminal stays configured; whoever reads the terminal's MCP config can act as that caller. Removing the caller revokes it.
- Long tasks never block a tool call longer than 30 seconds.
- Agents do not get `list_agents`, `get_task` or `watch_task`; they hear back in their inbox (0065).
