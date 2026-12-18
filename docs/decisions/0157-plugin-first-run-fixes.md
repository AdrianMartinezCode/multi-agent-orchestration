# 0157. Fixes from the first real plugin run: template agents take tasks and commit, `gate explain` reads the registry

- Status: accepted
- Date: 2026-12-18

## Context

The end-to-end run of [0154](0154-project-plugins.md) (E6, [first-run](../research/project-plugins/first-run.md)) registered a scaffolded plugin from a Claude Code session and gave its agent a task. Three gaps showed: the template's agent accepted tasks from nobody, could not commit its change, and `pnpm cli gate explain` did not know plugin agents.

## Decision

1. **The template's agent accepts tasks from anyone:** `accepts_tasks_from: ["*"]`, as most core agents have. A plugin exists to be handed work from a session or another agent; a narrower list is the author's edit, with the comment in the template saying what `"*"` means.
2. **The template's agent may `git add` and `git commit`.** Its task runs in its own worktree on its own branch (0073), so a commit there touches nothing else; push, merge and the rest stay out, as for core agents without a shipping role.
3. **`pnpm cli gate explain` loads the registry's plugins.** It reads `plugins.json` beside `--db` once, the same enabled, unbroken plugins `serve` loads (`registeredRoots`), so an explanation for `audio.mixer` matches the server's decision.
4. **The plugins guide says a session renews its agentbus connection after an update that adds tools**, since an MCP client reads the tool list when it connects.

## Consequences

Existing plugins scaffolded before this keep their own `agent.md`; their authors add the two lines. `test/plugin-template.test.ts` checks both lines of the template, `test/plugins-registered-roots.test.ts` the registry read.
