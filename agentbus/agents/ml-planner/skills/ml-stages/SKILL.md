---
name: ml-stages
description: The stages of a training effort, the problem card, the experiment record, and what each stage hands the next. Load it at the start of every ML planner task.
---
# ML stages

Why each rule exists: `docs/research/ml-agents/` in the orchestration repo (Rules of ML, Karpathy's recipe, the tuning playbook, MLE-bench and AIRA results, leakage studies).

## Problem card (`runs/<id>/PLAN.md`, top)

- **Task**: input, output, classes, one sentence each.
- **Metric**: the headline metric (for example F1 of the main class), plus per-class F1 and MCC. Why this one.
- **Data**: label sources, dev set, held-out test set (where, how many items, by whom labelled).
- **Baselines**: majority class, the current method in the product, a simple model (logistic regression).
- **Success bar**: the headline metric on the test set, above the best baseline with its 95% interval clear of it.
- **Budget**: compute (laptop CPU or rented machine), money, calendar.
- **Store**: the ML store path (`~/ml-store/<project>/`, holding `builds/`, `runs/`, `reports/`) and the held-out folder (`~/ml-heldout/<project>/`, read only by the evaluator).

## Stages, in order

| # | Stage | Agent | Done when |
| --- | --- | --- | --- |
| 1 | Harness and baselines on dev | `model-evaluator` | harness checked with perfect, majority and random predictions; every baseline scored on dev with intervals; interval width known; `ml/eval/heldout-works.json` published (one approved read of the held-out folder: ids and fingerprints only), so the curator's leak check can run |
| 2 | Data build | `data-generator` | build id with a card; small build checked first |
| 3 | Curation | `data-curator` | `go`, splits by work, label errors estimated per source. **Gate 1**: ask the caller |
| 4 | First model | `ml-engineer` | the simplest strong model (gradient-boosted trees for tabular features); sample run, then full run, 3 seeds |
| 5 | Leakage review | `reviewer` (lens `ml-leakage`) | no confirmed findings, or fixed, on every branch the run to be scored uses (a later experiment branch gets its own review) |
| 6 | Dev scoring and slices | `model-evaluator` | recomputed metrics, slices, worst books |
| 7 | Iterate | back to 2, 4 or 6 | one change per experiment, chosen from the slices |
| 8 | Bigger model | `ml-engineer` | only if two tree experiments in a row move dev less than its interval |
| 9 | Milestone test scoring | `model-evaluator` | **Gate 2**: the caller approved the exact run; seeded rerun matches |

Stages 1 and 2 may run at once. Stages 4 to 7 repeat.

## Choosing the next change

1. Fix data and labels where errors cluster (a source, a language, a layout) before touching the model.
2. Then features that would separate the confused classes in the worst books.
3. Then a small random search (tens of trials, grouped by work, on dev), best setting rerun with 3 seeds.
4. A change counts only if dev moves by more than its interval and the seed spread.

## Experiment record (written before the task is created)

Append it to `runs/<id>/PLAN.md` first, then task the agent with its text. An experiment without one does not start.

- **Hypothesis**: "Changing X from A to B raises dev <metric> on <slice or all>, because <cause the slices point to>." The cause comes from the last evaluation, not from taste.
- **One change**: the single variable that differs. Everything else is pinned and named: data build id, split, features, seeds, harness version, the baseline run id it is compared with. If two things must change together, they are one experiment only when neither can be tested alone; say why.
- **Confirms if**: the numeric bar, set from what the harness measured: the dev gain must exceed the interval width of the baseline and the seed spread. **Rejects if**: dev is no better, or worse than the baseline by more than its interval. Between the two the result is **inconclusive**: say "no effect shown", never "no effect", and do not stack another change on it.
- **Stops early if**: the run costs more than its cap (state it), the sample run does not beat majority class, or a check fails (a leak found, the harness disagreeing with a rerun). Stop and report; do not rescue the run by changing a second thing.
- **Data seen**: the dev slices only. The test set is never read to write or judge an experiment.

When the result arrives, add to the log line the verdict (confirmed, rejected or inconclusive) against this record, and keep the record unedited. A hypothesis that came from looking at the results (a slice that looks odd) is a candidate for the next experiment, not a finding of this one. If the plan changes midway (a different metric, a new baseline), log the deviation and its reason; do not rewrite the record.

Choosing the best of many trials (a random search) overstates its score; that is why the winner is rerun with 3 seeds and compared to the baseline on those, not on the search score.

## Budget

- Keep a quarter of the task's budget for Gate 2 (the evaluator's test scoring, about $1) and one fix round.
- Your own turns cost the most, since each resumes with the whole conversation: keep them short, pass ids and report paths rather than pasting results into the next task, and keep the experiment log in `PLAN.md`, not in messages.

## Rules

- The test set is scored at milestones only, after the caller approves, and never to choose between runs.
- Keep a running log; a hand-off is ids and text, not transcripts.
- Spend extra budget on independent attempts, not longer runs of one attempt.

The experiment record adapts K-Dense-AI/scientific-agent-skills skills/experimental-design and skills/hypothesis-generation (references/preregistration_and_open_science.md, hypothesis_quality_criteria.md) (MIT): record the plan before the data, falsifiers and an inconclusive zone, and planned versus after-the-fact results.
