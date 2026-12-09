---
name: pending-human
description: Which tasks wait on a person, and what you cannot see of it.
order: 3
---
`mcp__agentbus__list_tasks` with `all: true`: list the tasks in `input-required`, and who each waits on (its `requested_by`, the caller that must answer).

Pending approvals and `ask_human` questions are not visible to you. Say so, and that the human finds them in the page's "Needs you" or in `pnpm cli log`. Ending a task dismisses its pending approvals and questions (ADR 0093), so a cancel proposed from `checks/stuck-tasks.md` also clears them.
