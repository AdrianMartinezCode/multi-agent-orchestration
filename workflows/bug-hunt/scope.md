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

A `Continue` task asks nothing here: copy the old run files, take your own `git rev-parse HEAD` as the new base commit (keep the old one in `run.md`), and go to `fix` with the bugs it names.

**Out:** `run.md`.

**Go on** when scope and budget are settled.
