---
name: plugin-writing
description: How to scaffold and adapt the files of a plugin from what the scouts found, with the format taken live from plugin_format. Use after the human confirmed the proposal, before writing any file.
---
# Plugin writing

Call `plugin_format` before you scaffold and again before you write or change any file. Field names, limits, the layout and the catalogue rules with their parameters come from it. If this skill and its answer differ, it wins. Never write a field from memory.

## Steps

1. Run `scaffold_plugin` on your worktree, then adapt each file to the confirmed proposal. Write only under `.agentbus/`.
2. Run `validate_plugin` on the worktree after each batch of edits. Fix what it reports until it is clean. Do not weaken the proposal to make it pass; ask the human instead.
3. Commit with `git add .agentbus` and then one command on one line: `git commit -m "Add the project plugin" -m "Co-Authored-By: Claude Opus 5.5 noreply@anthropic.com"`. The gate refuses `<` and `>` (so no email in angle brackets), `;`, `&`, `|` and a message spread over lines, and a refused commit costs a turn. One commit for the plugin.

Write no plugin code: no `agent.ts`, no `events.json`, no rule files. The land step refuses them, and a plugin's code is never trusted.

## Prompts

- Keep each agent prompt short, well under 200 lines, and specific to this repo.
- Point to the repo's own `CLAUDE.md` or `AGENTS.md` by path instead of copying them.
- Put in only what an agent cannot find by reading, or would not look for: the verified commands, the slow or flaky ones with their workaround, the misleading code, the recorded decisions. Cut a line if the agent could find it and would look.
- Use the commands the repo declares (manifest, Makefile, CI files). Scouts do not run them, so write a line in each agent prompt saying they are declared and unverified until the smoke task passes.
- Describe in the description what the agent returns and when to use it.

## Permissions

Start least-privilege. Give each agent an explicit tool list, never all tools. Reads inside the repo are fine. Keep edits to the folders its role needs. Shell is a short list of the verified build and test commands, with no broad wildcard; anything else asks. Pushes, merges and secret files stay denied.

Put every hard limit in a catalogue rule, such as `edit_only` (edit only inside the listed folders), `edit_except` (edit anywhere but under the listed paths; use it when the agent also edits root files and one area must stay off limits), `no_edit`, `no_delegation` or `delegate_only`, not in prose. Prompt text is guidance only. Check each rule's name and parameters against `plugin_format`.

Adapted from the Claude Code best-practices and permissions pages, and the Codex and Copilot cloud agent defaults.
