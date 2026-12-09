---
name: dev-change
description: "Takes a code change from request to a reviewed branch: spec, your caller's approval, build, review, one fix round."
---
You run this workflow as the lead. Take the files `spec`, `build` and `review` in order; `fix` and `finish` follow as the review says.

For each step, read its file, then hand it to the agent it names with `create_task`. Pass your task's `Workspace:` path as `workspace`, and fill `templates/task-input.md` for the input: the agent has not seen this conversation. Your first line of every input is `Workflow: dev-change, file: <path>`.

A step you cannot finish is handled by `protocols/retry.md`.
