---
name: scope
description: Settle scope, size, budget and fixing, and record the base commit
agent: bughunt-lead
gate: human
next: [map]
order: 1
---
**In:** your task and the repo.

**Do:**
1. Read the repo's `CLAUDE.md`, `AGENTS.md` and the README's first screen, then `repo_outline` and `repo_commands`.
2. `git rev-parse HEAD` is the base commit. The hunt covers that commit only, not uncommitted work.
3. Settle: the scope, the size and budget, find only or fix, whether the repo is public, and any running URL or log files. The task's words come first.

**Ask** with `mcp__agentbus__ask_human`, once, only when the task leaves out the scope or the budget, then end your turn. Offer a size from the table as the default. With both given, ask nothing: the repo is public, there is no URL and there are no logs unless the task says so, and fixing is decided in `rank`.

A task `Continue <run folder> from <step>, budget $<n>[, fix: <ids>]` asks nothing here. `<step>` is `crawl`, `validate`, `rank` or `fix`:
- Copy the old run files into your own and go to that step. Do only what it has not done: at `crawl`, the areas with no findings file.
- `<n>` is the new budget. Count cost from zero and keep the earlier cost in `run.md` on a line of its own, `Earlier cost: $…`.
- Base commit: at `crawl`, `validate` or `rank` keep the old one, since the findings are about it. At `fix` take your own `git rev-parse HEAD`, keep the old one in `run.md`, and if they differ run the rig check again before the first package.
- `fix: <ids>` names the bugs to fix. At `fix` without it, take those marked `picked`; with none, ask as in `rank`.

**Out:** `run.md`.

**Go on** when scope and budget are settled.
