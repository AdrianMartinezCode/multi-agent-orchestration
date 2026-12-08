---
name: ml-stages
description: The stages of a training effort, the problem card, and what each stage hands the next. Load it at the start of every ML planner task.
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

## Budget

- Keep a quarter of the task's budget for Gate 2 (the evaluator's test scoring, about $1) and one fix round.
- Your own turns cost the most, since each resumes with the whole conversation: keep them short, pass ids and report paths rather than pasting results into the next task, and keep the experiment log in `PLAN.md`, not in messages.

## Rules

- The test set is scored at milestones only, after the caller approves, and never to choose between runs.
- Keep a running log; a hand-off is ids and text, not transcripts.
- Spend extra budget on independent attempts, not longer runs of one attempt.
