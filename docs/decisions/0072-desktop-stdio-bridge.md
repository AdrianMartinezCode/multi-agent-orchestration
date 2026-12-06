# 0072. Claude Desktop reaches agents through a stdio bridge run inside WSL

- Status: accepted
- Date: 2026-12-06

## Context

Outside sessions hand agents tasks through `/mcp/external` with an `external:<name>` token ([0066](0066-external-orchestrators.md)). Claude Code connects to it over HTTP. Claude Desktop's chat and Cowork run on Windows and take local MCP servers only as commands speaking stdio (`claude_desktop_config.json`); connectors added on claude.ai run from Anthropic's cloud and cannot reach `127.0.0.1`. The server runs in WSL; WSL forwards `127.0.0.1:7777` to Windows, and Windows has no Node.

## Decision

- **`pnpm cli mcp-stdio <name> [--port <n>]`** is a stdio MCP server that serves the six external task tools and forwards each call to `/mcp/external` of the running server over a fresh HTTP session. Every call is still the server's: gate, budgets, event log, page. It never writes to stdout except the protocol. When the server is down or refuses the token, the call returns an error that says so; the tool list comes from the code, so the client still sees the tools.
- **The token stays in WSL.** `pnpm cli external add <name> --save` writes it to `data/externals/<name>.token` (mode 600) instead of printing it, and prints the Desktop entry; `external remove` deletes the file.
- **The Desktop entry starts the bridge without a shell**: `wsl.exe -d <distro> --cd <checkout> -e <node> node_modules/tsx/dist/cli.mjs src/cli.ts mcp-stdio <name> --port <port>`, with node's full path, since a non-interactive WSL shell does not load nvm.
- **The `orchestrate` skill** is packaged by `pnpm skill:zip` into `data/orchestrate-skill.zip` for upload in Desktop's skill settings.
- Not used: the third-party `mcp-remote` bridge, which would need Node on Windows and the token in the Windows config.

## Consequences

- Desktop chat and Cowork can list agents, create, watch, reply to and cancel tasks as `external:<name>`; agents must accept that caller.
- Desktop has no plugin monitors: it follows tasks with `watch_task` or `get_task`. The page shows runs live as before.
- Each call starts an HTTP session; calls are rare, so the cost does not matter.
