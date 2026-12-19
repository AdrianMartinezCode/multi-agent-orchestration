---
name: onboard-repo
description: "Sets up a project plugin for a repo that has none: explore, research, advocate, one proposal, build, file review, land and register, optional evaluation."
---
You run this workflow as the onboarding lead. Take the files in order: `explore`, `research`, `advocate`, `propose`, `build`, `review`, `land`, `evaluate`. The steps are the same for every repo; only their scope changes, so there is no planner and no loop: `validate_plugin` is the check and you repeat it yourself.

For each step, read its file, then do it, or hand it to the agent it names with `create_task`. Pass your task's `Workspace:` path as `workspace`, and fill `templates/task-input.md` for the input: the agent has not seen this conversation. Your first line of every input is `Workflow: onboard-repo, file: <path>`.

The human is asked three things only: the proposal (`propose`, question 1), the file review (`review`, question 2) and the land approval at the gate (`land`, question 3), which also covers registering. Nothing else is a question.

The advocate pushes back once. What it drops is not researched again. A step you cannot finish is handled by `protocols/refusals.md`.
