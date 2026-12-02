# 0059. The Design plugin at project scope, skills only

- Status: accepted
- Date: 2026-12-02

## Context

The human asked for Anthropic's "Design" plugin (`design` in `anthropics/knowledge-work-plugins`) at project scope, so everyone working in the repo with Claude Code gets its skills, and without its connectors. The plugin ships seven skills and a `.mcp.json` with nine remote MCP servers (Slack, Figma, Linear, Asana, Atlassian, Notion, Intercom, Google Calendar, Gmail). Installing a plugin turns on its MCP servers, and the install command has no option to leave them out.

## Decision

- `.claude/settings.json` (committed) declares the marketplace (`extraKnownMarketplaces`) and enables `design@knowledge-work-plugins` (`enabledPlugins`), as `claude plugin marketplace add … --scope project` and `claude plugin install … --scope project` write them.
- The same file lists the plugin's servers in `deniedMcpServers`: the seven with a URL by `serverUrl`, and the two without one by their registered name (`plugin:design:google calendar`, `plugin:design:gmail`). The denylist works in any settings scope and only touches MCP servers, so the skills stay.
- Skills available: accessibility-review, design-critique, design-handoff, design-system, research-synthesis, user-research, ux-copy.

## Consequences

- Teammates get the skills after trusting the folder and accepting the marketplace and plugin when Claude Code asks; no connector starts or asks for sign-in.
- The URL entries also block the same services if someone adds them by hand in this project. To use one, remove its entry here (that is the "unless I ask for them" case).
- `claude plugin details` still lists the nine servers as part of the plugin; `claude mcp list` shows none of them.
