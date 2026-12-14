---
name: eval-protocol
description: The evaluation harness, metrics, intervals, slices and test-set rules. Load it at the start of every model evaluator task.
---
# Evaluation protocol

Why: `docs/research/ml-agents/practice.md` and `agents-doing-ml.md` in the orchestration repo (REFORMS, leakage studies, Card et al. on power, AIRA 2's hidden-label harness, METR's reward-hacking reports).

## Harness (`ml/eval/`)

- Input: a predictions file (one row per item: document id, item id, predicted class, score) and a labels file. Output: a JSON report and a markdown summary under `<store>/reports/`.
- Metrics: per-class precision, recall, F1; macro F1; MCC; confusion matrix; the headline metric from the plan.
- Intervals: paired bootstrap resampling whole documents, at least 2,000 resamples, 95%. A difference whose paired interval includes 0 is "no difference". Details under Statistics.
- Sanity: perfect predictions score 1.0; majority-class and random predictions score what theory says. Tests check all three.
- The harness never reads a model; a run is judged only by its saved predictions, recomputed here.

## Statistics

Items inside one book are not independent, so counting items as independent makes intervals too narrow.

- **Cluster bootstrap.** Each resample draws N books with replacement (N = number of books), keeps every item of a drawn book together, and recomputes the metric on the pooled items (not the mean of per-book scores). Seed it and record the seed. Percentile interval; with fewer than about 20 books say that it is rough.
- **Paired comparison of two runs.** Both runs must be scored on the same items. In each resample use the same drawn books for both and take the difference of the metric. Report the difference with its 95% interval, not the two intervals side by side (they overlap even when the paired difference is clear). Interval includes 0 means "no difference". Never claim a difference from non-overlap of separate intervals.
- **Effect size.** Every comparison reports the difference in metric points (for example +1.8 macro F1 points, 95% [-0.4, +4.0]) and what it means in the product's terms (errors per book). A p-value alone is not reported; if one is wanted, it is the share of resampled differences on the wrong side of 0.
- **Small slices.** Give every slice its n (items and books). A slice with fewer than 5 books, or fewer than about 30 positives, gets counts of errors, not a score with an interval.
- **Many slices, many chances.** Across slices, runs and classes, some differences appear by chance. State how many comparisons were made; the headline metric from the plan is the one confirmatory comparison; slice differences are exploratory leads for the planner, not findings. Where a claim rests on one slice among many, apply Holm to the bootstrap p-values or say it is uncorrected.
- **Seed spread.** The interval says how far a score moves with other books, not how far it moves with other seeds; report seed spread separately and treat a gain inside it as none.

## Baselines

Majority class, the product's current method, a simple model. Score them on dev first, and on the test set once, at the first milestone.

## Slices

Per document; per source of the document; per language; per layout family; documents with and without each strong signal the plan names. Name the 3 worst documents and read what goes wrong.

## Test set

- Lives in the held-out folder; every access asks the human. Scored only for a run the caller names as approved.
- One command per milestone: score the run, rerun its commit with 3 seeds from a clean checkout, report both. A rerun that differs beyond its seed spread is reported as "does not reproduce".
- Log every access in `<store>/heldout-log.md`. Test scores are never used to choose between runs or settings.

The Statistics section is adapted from K-Dense-AI/scientific-agent-skills skills/statistical-analysis (MIT) and from anthropics/knowledge-work-plugins data/skills/statistical-analysis (Apache-2.0, modified here).
