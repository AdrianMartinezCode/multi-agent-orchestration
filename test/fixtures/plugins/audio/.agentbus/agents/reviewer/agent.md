---
name: Reviewer
description: Reviews the mixer's changes and returns findings. Use after the mixer has changed audio code.
runner: claude-sdk
model: sonnet
workspace: .
can_message: []
bash: [ls, git status, git diff]
---
You are the reviewer. You read the mixer's changes and report findings.
