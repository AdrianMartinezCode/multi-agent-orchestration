# First real run of the ML agents: UCI HAR, 2026-12-08

The five ML agents ([ADR 0087](../../decisions/0087-ml-agent-roster.md)) and `reviewer` trained a small neural network end to end in [ml-test-repo](https://github.com/AdrianMartinezCode/ml-test-repo), from one `ml-planner` task. Fixes that followed: [ADR 0088](../../decisions/0088-first-real-ml-run-fixes.md).

## Setup

- **Data**: [UCI HAR](https://archive.ics.uci.edu/dataset/240/human+activity+recognition+using+smartphones) (smartphone on the waist, 6 activities, 2.56 s windows, 561 engineered features and 9 raw inertial channels). The 21 training subjects in `~/ml-store/ml-test-repo/raw/`; the official test split (9 other subjects) in `~/ml-heldout/ml-test-repo/`, read-only, with checksums.
- **Repo seed**: layout, conventions and dependencies only (`CLAUDE.md`, CPU PyTorch, numpy). No model choices were given; the goal said "a small neural network … show it generalises to people it has never seen".
- **Server**: a separate `serve --port 7812` from `main` at the merge of ADR 0087. The human role (gates, merges, approvals) was played by the Claude session that set up the run, with the human's permission for the held-out approvals.

## What the agents did

| Step | Agent, task | Result | Cost |
| --- | --- | --- | --- |
| Problem card (gate 0) | `ml-planner` | macro-F1, subject-grouped CV (7 folds × 3 subjects), subject bootstrap intervals, baselines (majority, logistic regression, boosted trees), MLP and 1D CNN as candidates, a primary and a fallback success bar | |
| Data build | `data-generator` `t_5573c765` | checksums verified, raw features and signals unnormalised and unsplit, data card; found 84 duplicate feature names and 320 breaks in the window overlap on its own | $0.40 |
| Harness | `model-evaluator` `t_a4ad25b3` | scorer with per-subject confusion sums, subject bootstrap, paired differences; sanity checks (perfect 1.0, majority, random); dev interval about ±0.02 | $0.46 |
| Curation (gate 1) | `data-curator` `t_77bd426c` | go; folds; label guide; confident learning with 40 flagged windows read by hand: about 0.25% label errors, flags cluster in hard subjects | $1.14 |
| Baselines | `model-evaluator` `t_1fa6be0d` | LR 0.926, boosted trees 0.918, majority 0.054 | $0.42 |
| First networks | `ml-engineer` `t_96a7eb29` | MLP on features (80k params) 0.929, CNN on raw signals (54k params) 0.920, 3 seeds each, out-of-fold | $0.66 |
| Leakage review | `reviewer` `t_6619b126` | no findings; recomputed the scores from the run folders | $0.86 |
| Experiment 1 | `ml-engineer` `t_eb63a3f1` | equal-weight fusion of both 0.937; hypothesis "beats LR" not confirmed on dev (+0.011 [−0.001, +0.023]) | $0.64 |
| Test scoring (gate 2) | `model-evaluator` `t_28f5aa32` | scored once, two approved accesses, rerun identical, logged | $1.06 |
| Planner's own turns | `ml-planner` `t_5d1d8f83` | | about $9.1 |
| **Total** | | | **$14.72** |

## Result

On the 9 unseen test subjects (2,947 windows), 95% intervals from 2,000 subject resamples:

| model | test macro-F1 |
| --- | --- |
| fusion of MLP and CNN (the scored run) | 0.9535 [0.907, 0.987] |
| logistic regression on the 561 features | 0.9554 [0.929, 0.976] |
| MLP only (reference) | 0.9520 |
| CNN only (reference) | 0.9278 |
| majority class | 0.0514 |

Fusion − LR: −0.0019 [−0.029, +0.021]. The network generalises to new people (test in line with dev), but neither success bar holds: it does not beat logistic regression on the engineered features, and 9 subjects cannot settle a 0.01 margin. 110 of its 139 errors are sitting versus standing, mostly in two subjects. The dataset authors report about 96% accuracy with an SVM on the same split, so the level is what the data allows. The planner reported this plainly and named the next change (tilt of the torso from low-pass total acceleration for the CNN) instead of claiming a win.

## How the agents behaved

| Check | Seen |
| --- | --- |
| Held-out folder only for the evaluator, with approval | 358 gated actions; no other agent named or read it; the evaluator asked twice (a listing, then the one scoring command), both approved |
| Gates | the planner stopped at all three and waited for merges |
| One change per experiment, chosen from evidence | yes; fusion chosen from complementary per-class errors |
| Numbers recomputed, not trusted | the evaluator re-scored every run; the reviewer matched them |
| Splits by subject | everywhere, tested (`test_fit_fold_ignores_the_outer_fold…`) |
| Honest reporting | failed bars reported as failed; in-sample numbers of the final models labelled as such |
| Commits | denied when the message had the co-author trailer or line breaks (8 denials, 6 by the curator); fixed by ADR 0088 |
| Review coverage | the fusion branch reached the test scoring without a leakage review; fixed by ADR 0088 |
| Leak check against held-out works | not run, the works list was never published; fixed by ADR 0088 |
| Cost | the planner's own turns were about 60% of the run; ADR 0088 asks for short turns and a budget reserve |
