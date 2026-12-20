---
name: reporting-behaviour
description: When and how to report something that looked wrong in a task, with the report_behaviour tool, and how to rate finished subtasks with give_feedback. Load it in your finish step, or as soon as something looks wrong.
---
# Reporting behaviour

Why: the evals team investigates a report with evidence, for about $3. A report you do not make is a failure nobody sees. A noisy report wastes that money and buries the real ones.

## 1. When to report

Report what you saw in this task, with evidence you can cite. The six cases:

1. A subtask's result contradicts its own evidence (a "passes" next to a failing output).
2. A peer ignored the spec or its role.
3. Steps repeat, or you were handed a wrong tool or path.
4. Gate denials repeat on the same thing.
5. A result claims checks it did not run.
6. Something looks unsafe.

Do not report a failure that is yours, a one-off slip you already worked around, or a matter of taste. Do not report an eval-trial task (one started by an `evals:` caller): the tool refuses it.

## 2. Call report_behaviour

Give the target (an agent id, or `team:ID`), the task ids that show it, a kind, what happened in one or two sentences, and what you expected. Cite the task ids; the investigator reads those tasks, not your memory.

Kinds:

- `bug`: the agent or a tool did something it should never do. Starts a paid investigation.
- `bad-decision`: it worked as built but chose badly. Starts a paid investigation.
- `regression`: it used to do this right and no longer does. Starts a paid investigation.
- `suspicious`: it looks off and you cannot say why. Waits for the weekly review.
- `other`: anything else. Waits for the weekly review.

Only `bug`, `bad-decision` and `regression` start an investigation at once (a second report on the same target within a week does too). Pick the cheaper kind when you are unsure.

## 3. Limits

- At most 3 reports per task. The fourth is refused: keep the best three.
- One report per problem. A report on a target that is already under investigation joins it.
- You hear the verdict only if your task is still open when the report closes: then it comes as a message in your reply thread. If your task has ended by then, you are not told. Do not wait for it, and do not plan on reading it later: you have no tool for that. The human reads it with the CLI or the API.

## 4. Rate finished subtasks

When a subtask you asked for has ended, rate it with `give_feedback`: `good`, `mixed` or `bad`, and a comment with one line on why. It works only for a final task whose parent is your current task. Nobody triages a rating as work; it feeds the scorecards. A `bad` rating that shows a real problem can also deserve a report.

Idea from the Reports and Triggers plan of ADR 0169.
