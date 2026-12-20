---
name: build
description: You write the plugin files and run validate_plugin until it is clean, then commit
agent: onboarding-lead
next: [review]
order: 5
---
Load `plugin-writing`. Call `plugin_format` before you write. Scaffold with `scaffold_plugin`, adapt the files to what the scouts found, and run `validate_plugin` on the worktree until it is clean (a `warnings` entry never blocks). Then commit as one line with `git add .agentbus` and `git commit`, no `<`, `>`, `;`, `&` or `|` in the message.

You write the markdown yourself. The prompt of a plugin agent that runs a product operation tells it to use the product's MCP or API tools and not edit the product's own files, and its rules match. Task `builder` only for a plugin agent that needs an `agent.ts`, with the target as `workspace` and the exact tools it needs; its code is never trusted. One `researcher` task only for stack knowledge nothing in the repo answers. Read your cost from the budget line; at the profiling cost plus the confirmed estimate, stop and ask the human whether to continue, narrow the scope or stop.
