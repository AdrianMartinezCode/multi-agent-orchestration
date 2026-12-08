---
name: eval-protocol
description: The evaluation harness, metrics, intervals, slices and test-set rules. Load it at the start of every model evaluator task.
---
# Evaluation protocol

Why: `docs/research/ml-agents/practice.md` and `agents-doing-ml.md` in the orchestration repo (REFORMS, leakage studies, Card et al. on power, AIRA 2's hidden-label harness, METR's reward-hacking reports).

## Harness (`ml/eval/`)

- Input: a predictions file (one row per item: document id, item id, predicted class, score) and a labels file. Output: a JSON report and a markdown summary under `<store>/reports/`.
- Metrics: per-class precision, recall, F1; macro F1; MCC; confusion matrix; the headline metric from the plan.
- Intervals: paired bootstrap resampling whole documents, at least 2,000 resamples, 95%. A difference whose paired interval includes 0 is "no difference".
- Sanity: perfect predictions score 1.0; majority-class and random predictions score what theory says. Tests check all three.
- The harness never reads a model; a run is judged only by its saved predictions, recomputed here.

## Baselines

Majority class, the product's current method, a simple model. Score them on dev first, and on the test set once, at the first milestone.

## Slices

Per document; per source of the document; per language; per layout family; documents with and without each strong signal the plan names. Name the 3 worst documents and read what goes wrong.

## Test set

- Lives in the held-out folder; every access asks the human. Scored only for a run the caller names as approved.
- One command per milestone: score the run, rerun its commit with 3 seeds from a clean checkout, report both. A rerun that differs beyond its seed spread is reported as "does not reproduce".
- Log every access in `<store>/heldout-log.md`. Test scores are never used to choose between runs or settings.
