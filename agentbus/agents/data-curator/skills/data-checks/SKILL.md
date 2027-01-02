---
name: data-checks
description: The checks a training data build must pass before training, with thresholds, and the data card. Load it at the start of every data curator task.
---
# Data checks

Why: `docs/research/ml-agents/data.md` in the orchestration repo (Breck's data validation, DocLayNet's split results, confident learning, label errors in test sets, deduplication, domain randomization).

## Mandatory (any failure is `no-go`)

1. **Schema.** Every item has the fields the label guide names, valid class values, and full provenance (work id, source, template or layout, generator commit). Per-document invariants hold (for example at least one main-class item, items in page order). The build has `manifest.json` (command, generator commit, seeds, per-source config, input and output hashes, counts) and its counts match `card.md` and the data; a build without it fails.
2. **Splits by work.** Every edition and render of one work is in one split. No item of a held-out work (`ml/eval/heldout-works.json`) is in the build: match by work id and by text fingerprint (MinHash over word 5-grams, Jaccard 0.8 or more counts as the same work). Same-series siblings of a held-out work are flagged.
3. **Source coverage and agreement.** Per source: items labelled, abstentions, class mix; where two sources label the same item, their agreement.
4. **Source accuracy on dev.** Each source's labels scored against the dev labels where the source covers dev works.
5. **Label errors.** Confident learning: out-of-fold predicted probabilities (folds by work), per-class thresholds; read at least 30 flagged items. A source above about 5% real errors is fixed before training.
6. **Drift.** Class mix and key feature distributions against the real dev documents: report the largest change in any single value's share (not chi-square); flag above 10 points. For a continuous feature (line length, font size, page count) report the two-sample KS statistic, not its p-value (with thousands of items every p-value is tiny); above 0.2 is flagged, and say which end of the range moved.
7. **Variety.** Layout or template count per class; a class seen in fewer than 10 layouts is flagged.
8. **Power.** With the held-out size the evaluator reports, can the change we hope for be told from noise? If not, say so. Give the smallest difference the dev size can show (a sensitivity analysis), with a bootstrap interval that resamples by work, not by item; never an "observed power" computed from a result.
9. **Duplicates.** Exact (hash of the normalised item text) and near (MinHash, Jaccard 0.9 or more) pairs. Any pair across train and dev is a leak: fail, and list the pairs. Within a split report the share of items that have a duplicate, per source and template; flag above 5%, because copies inflate the count without adding variety.
10. **Class balance per split.** Class shares in train and in dev, and the largest difference in one class's share (flag above 10 points, as in drift). A class with fewer than 30 items in dev cannot be scored reliably: flag it and say which metrics are then too noisy to use.

## Data card (`<store>/builds/<build-id>/curation.md`)

Counts per source, language, layout and class; split sizes by work; agreement and accuracy per source; estimated label error per source; drift numbers; duplicate share; class shares per split; known gaps and risks; the verdict.

The KS effect size, the sensitivity analysis and the dev-size remarks adapt ideas from K-Dense-AI/scientific-agent-skills skills/statistical-analysis (MIT); the rest is in-house.
