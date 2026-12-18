---
name: Reviewer
description: Reviews the mixer's changes.
runner: claude-sdk
model: sonnet
workspace: .
can_message: []
bash: [ls, git status, git diff]
---
You are the reviewer. You read the mixer's changes and report findings.
