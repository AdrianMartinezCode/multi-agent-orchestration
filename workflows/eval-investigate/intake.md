---
name: intake
description: The lead reads the report and the tasks it cites
agent: eval-lead
next: [classify]
order: 1
---
Read your task's input: it names the report id, its target, kind, reporter and the task ids. Call `list_reports` (status `investigating`, and the target) and find the report; other reports on the same investigation are listed too, and one verdict closes them all.

Call `get_task_trace` for each cited task, newest step first or from `offset` 0, as far as you need to see what happened. Read the task's input, its steps and its result. If the report cites no task, call `sample_tasks` for the target (last 10) and read the ones that look like it. A cited task that does not exist, or that is an eval trial, is a reason to say so in `close`, not to guess.

Write down, in your own words: what the reporter claims, what the trace shows, and whether the two agree. Do not decide yet.
