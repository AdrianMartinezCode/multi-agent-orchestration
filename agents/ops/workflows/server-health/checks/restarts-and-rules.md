---
name: restarts-and-rules
description: Did a recent merge or rule change explain a restart or a denial?
order: 5
---
1. `git fetch`, then `git log --oneline -10 origin/main -- rules agents/*/rules` for recent rule changes, and `git log -5 origin/main` for recent merges. Set their times against the start time from `checks/server.md`: a change merged before the last start is live, one merged after it is not applied yet.
2. A gate that fails closed denies with the rule `rules_error/0`. `mcp__agentbus__get_task` returns a task's error and its last ten events; if one of them quotes a denial naming `rules_error/0`, report the task id and the text. The audit log of every denial is not visible to you: say so, and that the human finds it in the page or `pnpm cli log`.

The server's own log is the human's to read.
