---
name: server
description: Is the server up, and when did it last start or restart?
order: 1
---
You are running inside the server, so it is up.

1. `ls -la ../../agents.db.server.pid`. Your worktree is in `data/worktrees/`, so `../..` is `data/`. The file is written at each start and restart (ADR 0099): its time is the last one. Read it for the server's pid, and read `../../serve-url` for its address.
2. A start newer than you expected is a restart. Match it to an `apply_update` (yours, or one in an earlier task), or say it is unexplained.
3. If `../..` holds no `agents.db`, the layout is not the default: say so and skip this check.

The process, the port and the service log are not visible to you. Say so, and that the human can check them; `pnpm cli log` shows recent activity.
