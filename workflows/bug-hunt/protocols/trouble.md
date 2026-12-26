---
name: trouble
description: What to do when a task fails, a finding or a repair does not hold, or a limit is reached
---
| Event | What you do |
|---|---|
| A task timed out twice or "failed" | Read its commits (`git log <start>..<branch>`) or its findings file first. Complete: send it on to the next step. Partial: send only the missing bugs, once. Nothing: one retry with half the scope, then "not covered". |
| A finding does not reproduce | Mark it `not reproduced` with what was tried. List it; do not rank or fix it. A picked bug that `builder` cannot reproduce comes back unfixed: mark it `returned`. |
| A repair fails its check | Park the package (see `review`). |
| A finding contradicts a decision | Mark it `accepted by <decision>` and list it for the human. |
| The final check fails | One `builder` task on your branch (see `finish`). |
| A command is denied | Retry once if the cause is clear, else put it in the report. It is not a question for the human. |
| Either cap in the limits table is reached (subtasks or budget) | Start nothing new, write the report, and end with the exact text of the follow-up task: `Continue <path of this run folder>, fix: <bug ids>`. |
