---
name: Bug hunt
eval_profile: team
description: Hunts the bugs of any git repository and returns a validated, ranked list, with the picked ones fixed on a local branch if asked. Use when you want the bugs of a repo or of a part of it found.
lead: bughunt-lead
members: [bug-crawler]
workflows: [bug-hunt]
---
A task names the repo, the scope and the budget. The lead runs it as the shape `bug-hunt` and asks the human only for the scope and budget and for which bugs to fix, when the task does not say. A step's agent sees only its brief.

- `bug-crawler` reads one area for bugs and writes each finding to a file. It changes no code and hands work to no one.
- `scout`, `verifier`, `debugger`, `builder`, `reviewer` and `ux-evaluator` are not members: they take steps to map, prove, check, fix, review and use the pages.

The files the lead and the crawler write are under `bughunt/<task id>/` in the writer's own worktree; `ux-evaluator` writes its report to `runs/<id>/UX-REPORT.md` in its own. The target's checkout is never edited, and the team pushes nothing and merges nothing into its branches. The server's worktree sweep, when the human switches it on, may push a hunt's commits only to a repository GitHub confirms is private.
