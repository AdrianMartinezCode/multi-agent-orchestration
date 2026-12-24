---
name: close
description: The lead closes the report with its verdict, so the reporter hears it
agent: eval-lead
next: []
order: 6
---
Call `close_report` with `report_id`, `verdict`, `severity` (required for `confirmed`, otherwise leave it out) and `summary`. It closes this report and every report linked to the same investigation, and delivers the verdict: an agent reporter gets it as a message in its task's thread, an outside session sees it through `list_reports`, and a person reads it from `pnpm cli evals reports` or the API. Nothing is sent to a `system` report.

If a proposal is waiting on the human's grant or a task was handed on, say so in the summary; the proposal's confirm step belongs to `eval-review`, not here.

End your turn with the report: **Report** (id and target), **Verdict** (and severity), **Evidence** (tasks read, repeats out of tasks, run id and pass@1 if any), **Act** (the proposal or handoff, or "none"), **Not done** (anything left out, including a handoff the guards refused).
