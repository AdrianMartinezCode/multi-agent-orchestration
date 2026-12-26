---
name: run-files
description: The formats of the run folder, a finding, a verdict line and the severity rules
---
Your files are in `bughunt/<task id>/` in your worktree. Give other agents absolute paths.

## run.md
The phase is one line at the top, `Phase: <step>`: replace it when the step changes, and write the phase nowhere else in the file. Then base commit, scope, size, budget and cost so far, public or private. Then one row per subtask:

`| step | task id | agent | state | path or branch |`

## map.md
The areas (name, paths, has a UI or not), the rig (install and test commands, their times, whether the tests run, how the UI starts), the tests that already fail at the base commit (or none) and the decision documents.

## bugs.md
First line `Critical: n, major: n, minor: n`. Then one block per root cause, critical first:

```
### B-01 <title>
Severity: critical|major|minor | Status: open|picked|fixed|parked|returned | Security: yes|no
<the original finding in full, with every trigger>
Merged ids: <ids or none>
Verdict: <the verdict line>
Proof: <command, or branch:file, or the whole text of a test that was not committed>
Package: <branch or none>
```

## report.md
Counts by severity, the bugs fixed with their branch, those open, parked or returned, findings not reproduced or accepted by a decision, each stricter behaviour a fix left for you to choose, the tests that already failed at the base commit, what was not covered or not run (the base commit, so uncommitted work is out), the cost, and the command to merge.

## A finding
```
### <prefix>-<n> <title>
Area: | Severity guess: critical|major|minor | Confidence: 0-100 | Security: yes|no
Place: path:line
Trigger: exact steps or input
Happens:
Should happen: and why (doc, decision, or plain sense)
Cheapest proof: command, query or test
```
A findings file ends with `## Not reached`: areas, paths and situations.

## A verdict line
`<id>: confirmed | not reproduced | accepted by <decision> | duplicate of <id> — critical | major | minor — proof (test and branch, or command) — wider class or none`

## Severity
- **Critical:** in normal use, data lost or corrupted, a usable security hole, or a wrong action in the human's name.
- **Major:** a wrong result or a block, with a workaround or in a less common case.
- **Minor:** the rest.
