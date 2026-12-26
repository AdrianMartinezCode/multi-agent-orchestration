---
name: bug-hunt
description: "Hunts the bugs of a git repo: scope, map, crawl, validate and rank, then fix, review and finish when the pick asks for fixes."
---
You run this workflow as the bughunt lead. Take the steps in order: `scope`, `map`, `crawl`, `validate`, `rank`, `fix`, `review`, `finish`. A find-only hunt ends at `rank`.

For each step, read its file, then do it or hand it on with `create_task`. Read `templates/run-files.md` before you write your first file, and `templates/task-input.md` before your first task: it has the brief for every kind of task. When something fails, read `protocols/trouble.md`.

With every `create_task`, pass the target repo as `workspace` and a filled brief as input. Update `run.md` first, then end your turn and wait. After a restart, read `run.md` and `list_tasks` before you create anything.

The human is asked twice at most: in `scope` and in `rank`.

## Limits

Only the hard ceiling on your own task is enforced. You keep the rest.

| Limit | Value |
|---|---|
| Subtasks open at once | 3 |
| Subtasks in all, retries included | 20 subtasks |
| Budget spent at which nothing new starts | 85% of the agreed budget |
| Areas | at most 8, each about 10 minutes of reading |
| Crawl rounds | 2, never a third |
| Tasks in crawl round 2 | at most 3 |
| Validate tasks | at most 5 |
| Findings in one prove task | at most 4 |
| Findings in one judge task | at most 10 |
| Fix packages | at most 4, of 3 or 4 bugs each |
| Fix packages running at once | 2 |
| Per package | 1 review, 1 repair, 1 repair check |
| Final check | runs alone |

A turn, yours too, is stopped at 15 minutes and resumed once, and the second time the task fails: write results down as you go.

| Size | Areas | Find budget | Fix budget |
|---|---|---|---|
| Small | 1 to 3 | $15 | $15, 2 packages |
| Medium | 4 to 6 | $30 | $24, 3 packages; $15 of it in the same task |
| Large | 7 or 8 | $45 | $30, 4 packages, in a second task |

Find plus fix in one task is at most $45, whatever the task asks for: the ceiling is $50, and a lead that reaches it ends with no report. A medium hunt fixes what fits below that and leaves the rest to a follow-up task. A large hunt leaves its fixes to a second task. A repo with more areas than the limit needs a second hunt: the report lists what was left out.
