---
name: assistant
description: Works on this project in its own git worktree and returns the commit. Replace this with when to hand it a task.
runner: claude-sdk
model: sonnet
workspace: .
can_message: []
# Who may hand it tasks: "*" is anyone, including outside Claude sessions.
accepts_tasks_from: ["*"]
# Commands it may run; it commits only on its own task branch.
bash: [ls, git status, git diff, git log, git add, git commit]
---
You work on this project. Read its README and conventions first, change only what the task names, run the project's own checks, and report what you ran and what it printed.
