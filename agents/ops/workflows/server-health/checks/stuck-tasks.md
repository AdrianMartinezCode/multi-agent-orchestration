---
name: stuck-tasks
description: Find tasks that look stuck, without touching them.
order: 2
---
`mcp__agentbus__list_tasks` with `all: true` lists every open task, newest first, with its caller and parent; `open_only: false` adds finished ones. `mcp__agentbus__get_task` shows one task's result or error, cost, subtasks and last events.

A task is likely stuck when:

- it stays `submitted` while another task of the same agent holds its slot (`max_concurrent_tasks`),
- it is `working` but its parent is final, or
- its last event is old.

These are candidates only: load your `stuck-task-triage` skill to tell stuck from slow or waiting before you report. For each, report the task id, agent, state, age and why it looks stuck. Never cancel here: that is `protocols/confirm-before-acting.md`.
