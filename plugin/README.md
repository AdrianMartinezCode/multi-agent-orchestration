# Claude Code side of the agent server

What an outside Claude Code session needs to hand the server's agents tasks ([ADR 0066](../docs/decisions/0066-external-orchestrators.md)). Packaging this folder as a plugin, with a live monitor, comes in iteration 11, E6.

## Set up a terminal

1. Start the server: `pnpm cli serve` (port 7777 by default).
2. Create a caller for the terminal and copy the command it prints:

   ```bash
   pnpm cli external add term
   ```

3. Run the printed `claude mcp add --transport http agentbus http://127.0.0.1:7777/mcp/external --header "Authorization: Bearer ..."` in the project where you use Claude Code.
4. Copy `skills/orchestrate/` into that project's `.claude/skills/` (or `~/.claude/skills/`).
5. Let agents accept the caller: `accepts_tasks_from: [external:term]` (or `"*"`) in their `agent.md`.

`pnpm cli external list` shows callers and when each was last seen; `pnpm cli external remove term` revokes the token.
