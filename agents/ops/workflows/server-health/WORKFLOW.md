---
name: server-health
description: "Runbook for a sick or stuck server: run the read-only checks that fit the symptom, report, propose actions, act only on confirmation."
---
You run this workflow as ops when the request is about the running system. It has no order: pick the checks that fit the symptom. Every check is read-only.

| Symptom | Checks |
| --- | --- |
| stuck, will not stop | `stuck-tasks`, `pending-human` |
| page down, restarted, slow | `server`, `restarts-and-rules` |
| denied, rules | `restarts-and-rules` |
| disk, clutter | `worktrees` |
| a health check, or no symptom | all of them, in the order the router lists them |

Read each check you pick with `read_workflow("server-health", "<path>")`. Then:

- Report with `protocols/report.md`.
- Act only as `protocols/confirm-before-acting.md` says.
- Hand off what you cannot or should not do yourself with `protocols/hand-off.md`.
