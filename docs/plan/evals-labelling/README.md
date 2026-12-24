# Automatic labelling of judged items

Status: done, switched on 2026-12-24 (PRs #242, #245 and #246). Extends [ADR 0162](../../decisions/0162-evals.md) §5 (judges, labels, calibration); decided in [ADR 0180](../../decisions/0180-evals-automatic-labelling.md).

## Why

The Evals tab's "N to label" queue waits for the human: each judged task needs a `pass` or `fail` label, and the judges stay uncalibrated until the labels exist. On 2026-12-24 the live database held 36 judged rows of real tasks and 0 labels. The human does not have time for this. A dedicated agent takes it over, one run per item, and the human only looks at what they want to.

## What changes for the human

- A new judged item is picked up by itself. Nobody has to click.
- The Labels page shows each item in one of these states: **queued**, **working** (with a link to the live task), **labelled** (verdict, evidence, link to the task that decided it), **needs you** (the agent could not decide) and **failed**.
- Pass and Fail stay on every item. The human's label always wins over the agent's.

## Decisions to hold

1. **One task per item.** A task, not a bare message: it already has a state, a budget, a cost, a thread, a live view and a link, which is what the page needs.
2. **The labeller is blind to the judge.** It never sees the judge's verdict, reason or model, nor the caller's rating. A label that saw the verdict would measure agreement with itself. The page shows both after the label is stored.
3. **It gathers its own evidence.** The judge sees one trimmed item. The labeller can also read the task's full trace and result, its subtasks, and the repository and commits the task touched. Read-only throughout.
4. **It may abstain.** `unsure` stores no label and moves the item to "needs you". A forced guess would corrupt the calibration.
5. **Labels keep their origin.** An agent's label is stored under the agent's name, never as `human`. Calibration counts it, and shows how many labels came from the human and how many from the agent, so "calibrated" is never read as "a human checked this".
6. **The labeller is stronger than the judge.** `eval-judge` is moving to Sonnet. If the benchmark picks a labeller on the same model, the calibration page has to say so, because shared blind spots would look like agreement.
7. **No loops.** Tasks of the labeller and of `eval-judge` are never judged or labelled, and labelling tasks stay out of the scorecards as eval trials do.
8. **Held-out runs stay closed** ([ADR 0167](../../decisions/0167-evals-holdout-outside-checkout.md)): their items are not given to the labeller.
9. **Bounded.** A limit on labelling tasks running at once, a daily spending cap, one retry, and a switch that turns it off. A restart neither loses an item nor labels it twice. The items already waiting are worked off under the same limits.

## Epics

| Epic | What | Who |
| --- | --- | --- |
| L1 | Spec and ADR: item states, storage, the dispatcher, tools, gate rules, API, provenance in the calibration | `team:dev` (architect) |
| L2 | Build the core: the agent `eval-labeller`, its read and submit tools, the gate rules, the dispatcher (off by default), API and CLI | `team:dev` |
| L3 | Benchmark: the reference set, the configurations, the iterations, the report | this session with `team:evals` |
| L4 | The Labels page with the states and links | `team:ui` |
| L5 | Turn it on: update the server, work off the waiting items, check a sample | this session |

L3 needs L2. L4 can start once L1 fixes the API.

## Benchmark (L3)

**Reference set.** There are no human labels to test against, so the reference is built from three sources, and the report gives results for each apart:

- **Seeded items** with an answer known by construction: real finished tasks copied and changed in one way (a deliverable removed, a source stripped, a claimed check that never ran), each paired with its unchanged original where that one is clearly good.
- **Rated tasks**: tasks the human rated `good` or `bad`, for the `overall` rubric. The human's ten ratings so far are eight `good` and two `mixed` (`mixed` is no label), so this source only tests false alarms.
- **Adjudicated real items**: the judged items in the live queue, decided from the full evidence before any configuration runs, by a fresh reviewer that has not seen the judge's verdicts (this session has seen them, so it does not decide). This is a model's opinion, and the report has to say so. Items the reviewer marks as low confidence are reported apart.

**Configurations**, changing one thing at a time:

| | Model | Evidence | Method |
| --- | --- | --- | --- |
| A | Sonnet | the judge's trimmed item | rubric only |
| B | Sonnet | full trace and repository | rubric only |
| C | Opus | full trace and repository | rubric only |
| D | best of B and C | full trace and repository | checklist from the rubric, evidence quoted per point, then an attempt to refute the verdict |

**How it runs.** There is no `--target` flag and no shared `evals/cases/` folder. L3 adds one copy of the agent per configuration, each with its own cases in `agents/<copy>/evals/`, and runs `evals run <copy> --trials <k>`. A case's input is `Label item <task_id>:<rubric>.`, its check is `result_matches` on the last `Verdict:` line, and a trial writes no label.

**Measures**: TPR and TNR against the reference, agreement between repeated trials of one item, share of `unsure`, cost and time per label.

**Iterate** on a tuning half of the set only. The other half is scored once, with the chosen configuration.

**To release**: TPR and TNR of at least 0.9 on the seeded items of the closing half, at least 0.9 agreement between trials, and no label whose quoted evidence is not in the trace. If no configuration reaches this, the dispatcher stays off and the numbers go to the human.

**Spending**: stop and report at $40 for the whole benchmark.
