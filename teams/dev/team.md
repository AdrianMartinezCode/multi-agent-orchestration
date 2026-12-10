---
name: Software development
description: Takes a code change from request to a reviewed branch (spec, approval, build, review, one fix round). Use to hand off a whole change in a repo.
lead: lead
members: [scout, architect, builder, reviewer, debugger]
workflows: [dev-change, verify-change]
---
The lead does not read or write code. It hands each step to one member with `create_task`, passes the `Workspace:` path as `workspace`, and gives the member the full input: members have not seen the conversation. The steps are in the `dev-change` workflow.

- `architect` writes specs.
- `builder` is the only member that writes code.
- `reviewer` reviews the builder's branch.
- `scout` answers code-map questions for a big or unfamiliar area.
- `debugger` takes a bug or a failing check to its root cause and fixes it.
