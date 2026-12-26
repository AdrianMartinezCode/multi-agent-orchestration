---
name: Bug hunt
eval_profile: team
description: Hunts the bugs of any git repository and returns a validated, ranked list, with the picked ones fixed on a local branch if asked. Use when you want the bugs of a repo or of a part of it found.
lead: bughunt-lead
members: [bug-crawler]
workflows: [bug-hunt]
---
A task names the repo, the scope and the budget. The lead routes each step to the agent that owns it and asks the human only for the scope and budget and for which bugs to fix, when the task does not say. The members have not seen the conversation, so the lead gives each the full input.

- `bug-crawler` reads one area for bugs and writes each finding to a file. It changes no code and hands work to no one.
- `scout`, `verifier`, `debugger`, `builder`, `reviewer` and `ux-evaluator` are not members: the lead hands them tasks to map, prove, check, fix, review and use the pages.

The files the lead and the crawler write are under `bughunt/<task id>/` in the writer's own worktree; `ux-evaluator` writes its report to `runs/<id>/UX-REPORT.md` in its own. The target's checkout is never edited, and nothing is pushed or merged into its branches.
