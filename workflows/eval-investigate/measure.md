---
name: measure
description: The lead checks whether it repeats, with the scorecard, recent tasks and one small regression run
agent: eval-lead
next: [verdict]
order: 3
---
Test the lean from `classify` with the cheapest evidence that can change it.

1. **Scorecard.** `get_scorecard` for the target: is the dimension the report touches weak, and is `n` large enough to say so?
2. **Recent tasks.** `sample_tasks` for the target with `n` 10; read the traces (`get_task_trace`) of those that match the report. Count how many show it out of how many you read.
3. **Recorded verdicts.** The judge sample (`judge_sample`, an outside tool) cannot take task ids, so do not ask for a fresh judging of the cited tasks. Use the verdicts already recorded beside the labels, which `sample_tasks` and `get_task_trace` show, together with the trace, and say in your notes that you did so.
4. **One run, only when it can decide.** When the report is a regression, or the lean is `confirmed` and the cases that already exist would catch it, call `run_eval` for the target on `regression` with `trials` 3, and with `ref` set to the designer's branch when the cases are not merged. End your turn; do not poll. The run's end message arrives in this thread: read it with `get_eval_run`, then go on. Do not start a run when the trace already settles the verdict, and never start a second one.

Write what you found: the repeats out of the tasks read, the dimension numbers, the run if any, and what each does not show.
