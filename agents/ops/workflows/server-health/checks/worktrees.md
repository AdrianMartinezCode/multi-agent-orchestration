---
name: worktrees
description: Count the worktree folders and find the ones left by finished tasks.
order: 4
---
1. `ls -la ../../worktrees` (`../..` is `data/`). Count the folders per agent.
2. For a folder named `<agent>@task@<id>`, `mcp__agentbus__get_task` with that id shows whether the task is final. A final task's folder is a leftover.

You cannot measure sizes or delete anything. Propose that the human run `pnpm cli worktrees --prune`.
