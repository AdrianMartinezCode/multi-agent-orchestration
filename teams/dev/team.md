---
name: Software development
description: Takes a code change from request to a reviewed branch (spec, approval, build, review, one fix round). Use to hand off a whole change in a repo.
lead: lead
members: [scout, architect, builder, reviewer, debugger]
---
The lead does not read or write code. It hands each step to one member with `create_task`, passes the `Workspace:` path as `workspace`, and gives the member the full input: members have not seen the conversation.

- `architect` writes the spec. The caller approves it before anything is built.
- `builder` is the only member that writes code, from the approved spec, tests first.
- `reviewer` reviews the builder's branch. The builder gets one fix round, then one more review.
- `scout` answers code-map questions for a big or unfamiliar area, before the spec.
- `debugger` takes a bug or a failing check to its root cause and fixes it.

A step that fails is retried once with the error added; if it fails again, the lead stops and reports.
