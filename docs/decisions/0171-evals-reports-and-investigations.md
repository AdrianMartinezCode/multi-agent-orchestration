# 0171. Evals: reports from four triggers and a short investigation

- Status: accepted
- Date: 2026-12-20

## Context

The weekly `eval-review` ([0162](0162-evals.md) §6) is the only thing that starts an evaluation. Something seen to go wrong in the meantime (a subtask's result that contradicts its own evidence, a peer that ignored the spec, a timeout that keeps coming back) waits for the next review or is lost. The plan ([E7](../plan/evals/README.md)) wants one inbox that a person, an outside session, an agent or the numbers themselves can write to, and one standard, cheap investigation behind it.

## Decision

Amends [0162](0162-evals.md). Built through `team:dev`, in eight pieces; the spec is `docs/plan/evals/E7-spec.md`.

1. **A report is its own table.** `eval_reports` (evals migration v24), not a kind of `eval_findings`: a report names several tasks, a reporter, a status, a linked investigation and a verdict. Kinds: `bug`, `bad-decision`, `suspicious`, `regression`, `other`. Status: `open`, `investigating`, `closed`.
2. **One service, four triggers.** `openReport` (`app/reports.ts`) is behind the CLI (`evals report`) and the API (reporter `human`), an outside session's `report_behaviour` (reporter `external:<name>`), an agent's `report_behaviour` (reporter the agent, with its task and reply thread) and the daily signal check (reporter `system`). It refuses a target that is not a known agent or `team:<id>`, a cited task that does not exist, and a task of an eval trial (a task whose root was requested by `evals:*`).
3. **Noise control, in this order.** (a) An investigation already open on the target takes the new report (`joined`). (b) A `bug`, `bad-decision` or `regression` report, or the second report on the target within 7 days, starts an investigation, and the earlier open reports of that week link to it. (c) Anything else stays `open` for the weekly review. Only (b) spends money, about $3.
4. **Investigations are created as `human`.** The hub (`adapters/reports.ts`, set from `onStart` like the run starter) makes the `eval-investigate` task for `eval-lead` with `requestedBy: "human"` and a $3 budget. Not as the reporter: `eval-lead` takes tasks from `human` and `external:*` only, and that list stays. Not as an `evals:` caller: scorecards and feedback treat those tasks as trials. The hub applies the create through `applyTaskOps`, without the async `createTask` gate check, which a turn cannot wait for; the tool call that led to it already passed the gate, and a person's CLI or API call is the human acting.
5. **Cost guards.** The daily check starts at most **3 investigations a day** (counted from the system reports, so a restart keeps the count); a signal past the cap is recorded `open`. An agent may file at most 3 reports from one task, and an eval trial never reports. A signal key is not reported again within 7 days.
6. **Verdicts.** `close_report` (the evals lead only) closes the report and every report linked to the same investigation, with `confirmed` (needing a severity of `low`, `medium` or `high`), `not-reproduced`, `one-off` or `not-an-agent-problem`. An agent reporter hears it as a message in its reply thread, through `tellThread` (the run-end message's function, now exported), only if its task is still open. `tellThread` skips a task that is already finished, and then the agent is not told: its report still closes, but `list_reports` is offered only to agents that run evals, so no other agent can read the verdict later (a person reads it with the CLI or the API). An outside session is subscribed to the investigation task when its report starts one and reads the verdict with `list_reports` (its own reports only). A person reads it with the CLI or the API; the system hears nothing.
7. **Agent ratings are never triaged.** `give_feedback` becomes an agent tool: a task rates a final subtask it asked for. The row has source `agent` and status `noted`, so the feedback agent does not open a triage task for it. The `feedback.source` CHECK allowed only `user` and `model`, so migration v25 rebuilds the table with `agent` added; the external tool's source enum stays `user` and `model`. The gate term is `rate_task(TaskId)`, allowed for every agent but a judge.
8. **A daily signal check.** Pure code (`app/signals.ts`) read from `onStart` on an hourly clock tick, acting once per UTC day like the watchdog: a dimension's last full week below the pooled Wilson low of the four before it; a regression case that passed in the previous finished run and fails in the latest; two or more bad ratings on a target in 7 days; two timeouts on one task, or a stall.
9. **The workflow.** `workflows/eval-investigate/` has six steps (`intake`, `classify`, `measure`, `verdict`, `act`, `close`); only `act` asks the human (`propose_change`), for a confirmed report that needs a change.
10. **The gate.** `report_behaviour(Target)` is denied to an agent with `judges_evals` and to `evals:` callers; `list_reports` is an eval read for every role; `close_report` is the lead's.

### Departures from E7 in the plan

Accepted by the lead:
- The human's notice of a verdict is left to the page; the server gives the CLI and the API.
- Signals are computed only in the daily check, not on every read of a scorecard.
- Cost guards the plan did not have: 3 system investigations a day, one stall report per target per week.
- The `measure` step uses the recorded verdicts and the trace, because `judge_sample` cannot take task ids; `judge_sample` is not changed.

## Consequences

- Anyone who sees something wrong has one place to say it, and the reporter gets an answer.
- A bug report costs about $3, and nothing else does until a second report arrives. A noisy agent can file three reports a task, and the cost is bounded by the investigation being shared (rule 3a).
- **Trust:** a report's text is data from someone else. The investigation's input says so, and `eval-lead` reads it as such. A report cannot cite an eval trial or a held-out case.
- **Watch:**
  - whether agents report often enough to matter, or too often;
  - whether the daily check's dimension drops are noise at small `n` (guards: 3 tasks in the week and 10 pooled);
  - whether the human wants the verdict on the page.

## As built

- **Signal keys** include the target: `dim:TARGET:DIM:WEEK`, `bad:TARGET:WEEK`, `stall:TARGET:WEEK`; `flip:CASE:RUN` names a case and a run. `bad` and `stall` use the week of the newest task, so the same ratings keep one key as days pass.
- **A flip or a dimension report cites no tasks.** A bad-ratings or stall report cites up to 5.
- **Guards on a dimension drop:** the last week needs 3 scored tasks and the four weeks before it 10 pooled. Only calibrated judge tiles count among the judged dimensions. A flip is reported only for a run that ended in the last 7 days.
- **Linked reports:** when an investigation starts, the earlier open reports on the target from the last 7 days link to it and close with it.
- **A failed start** (no `eval-lead`, or the daily cap) leaves the report `open`; the CLI and the API answer with a `warning`.
- The human's report through the CLI or API needs a running server to carry out the investigation task.
