# 0123. A workflow kind says where its runs are

- Status: accepted
- Date: 2026-12-10

## Context

The step chip of a run (`review 3/5` in the runs table, the step on thread and task rows) comes from the rule of [0115](0115-thread-summary-and-workflows-api.md): the root step whose agent is the agent of the newest open subtask. For the new kinds that rule is wrong. An adaptive run ([0120](0120-adaptive-workflows.md)) counts library files instead of plan steps (`build 2/8` for a five-step plan), and a verification loop ([0119](0119-verification-loop-workflows.md)) has its iteration only inside its panel.

## Decision

- `WorkflowKindDef` gains `runStep(wf, task, store)`: where an open run task is, as `{ step, stepIndex, steps }`, or undefined for no step. Kinds without it keep the 0115 rule.
- `verification-loop`: the phase and iteration of the last iteration over the cap, `verify 2/3` or `make 1/3`.
- `adaptive`: the first step that runs now (running, else ready once the plan may run), with the number of done or skipped steps plus one over the plan's step count, `build 3/5`. No step while the plan waits for approval or has none.
- `RunReader` asks the kind for runs (`steps` is then the kind's count) and for `step` on tasks and threads. A finished run has no step, as before.

## Consequences

- The runs table reads the same as each kind's panel.
- On thread and task rows the page looks the step up in the workflow's root steps; a loop phase or a plan step is not one, so those rows show `verify-change · verify` without a place.
- The run reader loads the workflow once per name per request, as it already did for its steps.
