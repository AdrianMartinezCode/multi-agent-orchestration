---
name: explore
description: The scout maps the repo, up to four scouts, one question each
agent: scout
next: [research]
order: 1
---
Read `CLAUDE.md`, `AGENTS.md` and the README's first screen yourself, and call `plugin_format`, `mcp__agentbus__list_agents` and `mcp__agentbus__list_plugins` for the format and the core roster.

Then task `scout` once per part of the repo that is big or unfamiliar, at most 4 scouts in all, each with one code-map question (a folder, a layer, the build and test layout, the CI files). Pass the target as `workspace`. Send no scout for a small repo you can read yourself. No scout runs a command: every command is declared and unverified until the smoke task of `evaluate`.

Keep the maps for `research`. Aim to spend little here; the profiling budget is about $5 across `explore` and `research`.
