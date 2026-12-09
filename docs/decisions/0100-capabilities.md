# 0100. Capabilities: extra powers an agent opts into, starting with a browser

- Status: accepted
- Date: 2026-12-09

## Context

Claude Code sessions on the desktop and in the terminal can drive a browser (this repo's own `.mcp.json` runs Playwright MCP for checking the page, [0056](0056-browser-check.md)). Our agents could not: a Claude agent runs with `--strict-mcp-config` and only agentbus ([0023](0023-agentbus-mcp-endpoint.md)), and a native agent has only the bus tools and its `agent.ts` tools ([0082](0082-agent-code-tools.md)). Agents need to open pages to gather information, and to debug a UI change: take screenshots, read the page structure, run JavaScript in the page, read console messages and the network calls it made.

A browser is the first of several such pieces (a dev server, a database console, a mail sandbox…). Each one, added ad hoc, would touch both Claude runners, the native loop, the prompt and the gate. `agent.ts` tools do not fit: they are one agent's code, run in the server process, and a browser session is a long-lived child process with dozens of tools that every agent should share.

## Decision

- **A capability** is a definition in `src/capabilities/<name>.ts`, registered in `src/capabilities/registry.ts`. It is `{ name, description, parseOptions, server, prompt, denied, risky, target? }` (`src/capabilities/types.ts`): one MCP server over stdio for the agent's turn, its options, lines for the system prompt, the tools the gate always denies, the tools that ask in a tainted thread, and what a call reaches (a URL), for agents' own rules.
- **Opt-in per agent** with `capabilities:` in `agent.md`: a list of names (`[browser]`) or a mapping of names to options (`browser: { origins: [...] }`). Read by `native`, `claude-cli` and `claude-sdk`; `runner: code` has no model to use one, so the key is an error there. Unknown names and options fail the load.
- **One MCP server per capability, per turn**, for every model-driven runner:
  - `claude-cli`: an extra `stdio` entry in `--mcp-config`, next to agentbus; `--strict-mcp-config` stays.
  - `claude-sdk`: the same entry in `mcpServers`.
  - `native`: the runtime is the MCP client (`CapabilitySession`, `@modelcontextprotocol/sdk`). The servers start when the turn starts and stop when it ends; their tools are offered to the model under the names Claude sees, `mcp__<name>__<tool>`. Image content is left out (native models cannot see it) and results are cut at 30,000 characters. A server that does not start fails the turn. A native turn with a capability may run 25 tool rounds instead of 5, since each browser step is a call.
- **One gate rule for both kinds of agent.** A call to `mcp__<cap>__<tool>` is the action `tool(Name, capability(Cap, Tool, Target))` (`Target` a URL or `none`). Facts: `capability(Agent, Cap)` from the frontmatter, `capability_denied(Cap, Tool)` and `capability_risky(Cap, Tool)` from the registry. `capability_denied/2` denies first; then `capability_allowed/2` allows an agent the tools of the capabilities it lists and denies the rest. A risky capability tool asks in a tainted thread (`tainted_thread/1`). Agents' own `restrict/3` rules can tighten by tool or target ([0083](0083-agent-rules-restrict-only.md)), for example only `http://localhost` URLs. MCP servers that are not capabilities stay denied by `default_deny/0`.
- **The browser capability** wraps Playwright MCP (`@playwright/mcp`, now a runtime dependency), run with the server's own Node: headless Chromium, `--isolated` (no profile, cookies or logins kept between turns), output files in `data/capabilities/browser/<agent>/` with absolute paths in replies, console level `info`. Options: `origins` and `blocked_origins` (Playwright's allow and block lists; not a security boundary), `headless`, `viewport`, `device`. Denied: `browser_run_code_unsafe` (runs Playwright code in the server's Node, outside the page). Risky: `browser_file_upload`, `browser_fill_form`, `browser_type` (send local files or typed data to a site). `browser_evaluate` is allowed: it runs inside the page's sandbox, and it is what debugging a UI needs. The target of `browser_navigate` and `browser_tabs` is their `url`.
- **Agents**: `debugger` and `builder` (to check a UI they fix or build) and `researcher` (pages that need JavaScript) get `capabilities: [browser]`.
- `pnpm smoke:capability [url]` starts the browser capability as a native turn would, with no model, and opens a page.

## Consequences

- A new capability is one file in `src/capabilities/` and a line in the registry; no runner, prompt or `gate.pl` change. The guide is [docs/guides/capabilities.md](../guides/capabilities.md).
- The browser's state lasts one turn. A flow that spans turns (log in, then check) has to redo its steps; a kept profile per thread is possible later through options.
- The browser reaches servers that are already running. Agents' Bash runs in the foreground only ([0080](0080-foreground-subagents.md)), so an agent cannot start a dev server and keep it up while it browses; a dev-server capability is the natural next piece.
- `origins` is a convenience, not a fence: redirects and pages can still reach elsewhere. Pages are untrusted text; the prompt says so, and risky tools ask in tainted threads.
- Native agents start the servers on every turn whether or not they browse (Chromium itself starts on the first browser call).
- The page shows capability calls as tool calls; the definition panel does not list capabilities yet.
