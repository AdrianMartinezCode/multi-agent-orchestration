---
name: trouble
description: What to do when a task fails, a finding or a repair does not hold, or a limit is reached
---
| Event | What you do |
|---|---|
| A task timed out twice or "failed" | Read its commits (`git log <start>..<branch>`) or its findings file first. Complete: send it on to the next step. Partial: send only the missing bugs, once. Nothing: one retry with half the scope, then "not covered". |
| A finding does not reproduce | Mark it `not reproduced` with what was tried. List it; do not rank or fix it. A picked bug that `builder` cannot reproduce comes back unfixed: mark it `returned`. |
| A repair fails its check | Park the package (see `review`). |
| A hook refuses a commit of `builder`'s, for a test that already failed | If a picked bug is why that test fails, send it first and alone, on a new branch name, and start the other packages from your branch after its merge. Otherwise no fix can be committed: send no more packages, mark the bugs `returned`, and name in the report the hook, the test and the worktrees with uncommitted changes. |
| A finding contradicts a decision | Mark it `accepted by <decision>` and list it for the human. |
| The final check fails | One `builder` task on your branch (see `finish`). |
| A command is denied | Retry once if the cause is clear, else put it in the report. It is not a question for the human. |
| Either cap in the limits table is reached (subtasks or budget) | Start nothing new, write the report, and end with the exact text of the follow-up task. |

## The follow-up task
`Continue <run folder> from <step>, budget $<n>[, fix: <ids>]`

- `<run folder>`: the absolute path of this run folder.
- `<step>`: the first step not finished, `crawl`, `validate`, `rank` or `fix`. A hunt stopped in `review` or `finish` continues from `fix`, with the bugs not merged. With nothing crawled yet, say to send the hunt again instead.
- `<n>`: what the table gives for what is left, at most $45.
- `fix: <ids>`: the bugs to fix, when they are picked. Leave it out otherwise.
