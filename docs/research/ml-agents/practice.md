# Best practices for an end-to-end supervised ML training workflow (small team)

Desk research, 2026-12-08. "Read" = page or full text fetched and read; "snippet/abstract" = only the abstract or a search result was available.

---

## 1. Production ML engineering (Google)

### 1a. Zinkevich, Rules of Machine Learning (Google)
- URL: https://developers.google.com/machine-learning/guides/rules-of-ml — **read** (all 43 rules)
- Rules:
  1. Rule 1/3: launch with a heuristic first; switch to ML once you have data and the heuristic gets complex. Rule 7: turn heuristics into features.
  2. Rule 2/13: design and implement metrics first; pick a simple, observable, attributable first objective.
  3. Rule 4/5/14/17: keep the first model simple (interpretable, directly observed features) and get the infrastructure right; test ingestion and export separately from learning (check feature columns are populated; same model gives same scores in train and serve).
  4. Rule 9/10: sanity-check before export (e.g. held-out AUC); watch for silent failures (shrinking feature coverage, stale tables); inspect samples manually.
  5. Rule 24/25/26: measure the delta between models on a sample (a model vs. itself should be ~0); judge by how outputs are used (precision at the operating threshold), not log loss; look for patterns in errors and create features from them.
  6. Rule 32/33/37: share feature code between training and serving; split by time (train ≤ Jan 5, test ≥ Jan 6), expect a modest, not sharp, drop; measure train/serve skew. Rule 41: on a plateau, add qualitatively new information rather than refining existing signals.

### 1b. Breck et al. 2017, The ML Test Score
- URL: https://research.google/pubs/the-ml-test-score-a-rubric-for-ml-production-readiness-and-technical-debt-reduction/ ; PDF https://storage.googleapis.com/gweb-research2023-media/pubtools/4156.pdf — **read** (PDF text extracted)
- 28 tests in 4 sections (7 each): Data, Model, Infrastructure, Monitoring. Scoring: 0.5 point per test done manually and documented, 1 point if automated and repeated; final score = **minimum** of the 4 section sums. 0 = research project; (1,2] first pass at productionization; (2,3] reasonably tested; (3,5] strong; >5 exceptional. Survey of 36 teams.
- Rules:
  1. Data 1/2/3: capture feature expectations in a schema; every feature must earn its keep (check with one-or-two-feature models or leave-one-feature-out); drop ε-features whose cost exceeds benefit. Data 7: input feature code is unit tested.
  2. Model 3: all hyperparameters tuned (grid or smarter search); tuning also surfaces reliability bugs.
  3. Model 5: "A simpler model is not better" — regularly compare against a very simple baseline (e.g. linear with few features) to confirm the pipeline and justify complexity.
  4. Model 6: model quality is sufficient on all important data slices.
  5. Infra 1: training is reproducible — training twice on the same data should give identical models (seed RNGs; beware init order and multithreaded data ordering). Infra 3: integration-test the full pipeline. Infra 4: validate quality automatically before "blessing" a model — loose thresholds vs. a validation set for slow drift, tight thresholds vs. the previous model's predictions for sudden drops.
  6. Monitor 2/5/7: data invariants hold for inputs; model is numerically stable (no NaN/inf); prediction quality has not regressed.

### 1c. Sculley et al. 2015, Hidden Technical Debt in ML Systems
- URL: https://papers.nips.cc/paper/2015/hash/86df7dcfd896fcaf2674f757a2463eba-Abstract.html (PDF read via proceedings link) — **read** (PDF text extracted)
- Rules:
  1. CACE ("Changing Anything Changes Everything"): features are entangled; change one thing at a time and re-evaluate the whole.
  2. Underutilized data dependencies (legacy, bundled, ε-features): detect with exhaustive leave-one-feature-out evaluation and remove them.
  3. Unstable data dependencies: consume a versioned copy of input signals.
  4. Glue code / pipeline jungles / dead experimental codepaths: a mature system may be ≤5% ML code and ≥95% glue; delete dead experiment branches; design data collection and feature extraction holistically.
  5. Configuration debt: configs should be small diffs from a previous config, easy to diff visually between two models, assertable (number of features, data dependencies), checked in and code-reviewed.
  6. Fixed thresholds go stale when the model is retrained; learn thresholds on held-out validation data. Monitor prediction bias (predicted label distribution ≈ observed), sliced by dimension. Reward deletion of features and reproducibility as much as accuracy gains.

---

## 2. Training recipes

### 2a. Karpathy 2019, A Recipe for Training Neural Networks
- URL: https://karpathy.github.io/2019/04/25/recipe/ — **read**
- Stages: (1) become one with the data, (2) end-to-end skeleton + dumb baselines, (3) overfit, (4) regularize, (5) tune, (6) squeeze.
- Rules:
  1. Spend hours inspecting examples (duplicates, corrupt labels, imbalance); write code to search/filter/sort and plot distributions; outliers reveal bugs.
  2. Fix the random seed; disable augmentation and extras at first; evaluate on the full test set, not smoothed batch losses.
  3. Check loss at init (softmax ≈ −log(1/n_classes)); init final bias to class prior (1:10 → p=0.1); compare to a human baseline and an input-independent (zeroed-input) baseline.
  4. Overfit a single batch of as few as 2 examples; visualize exactly what goes into the model (right before `y_hat = model(x)`).
  5. Don't be a hero: copy the simplest related architecture; Adam lr 3e-4; constant LR first, tune decay last; add complexity one thing at a time.
  6. Regularize: more data first, then augmentation, pretraining, smaller inputs/model, weight decay, early stopping; tune with random search, not grid; ensembles give ~2%.

### 2b. Google Deep Learning Tuning Playbook
- URL: https://github.com/google-research/tuning_playbook — **read** (first ~100k of 126k chars)
- Rules:
  1. Start with a simple, fast, low-resource config that is clearly better than chance; constant LR, smaller model.
  2. Incremental tuning loop: narrow goal → experiment → learn → adopt only with strong evidence and if gain outweighs added complexity. Spend most effort on exploration (insight), little on exploitation.
  3. Classify hyperparameters as scientific / nuisance / fixed; optimize nuisance ones for a fair comparison. Use quasi-random search during exploration, Bayesian optimization at the end.
  4. Check the best trial isn't on the search-space boundary; check fraction of infeasible (diverged) trials.
  5. Run the best trial N times to measure retrain variance; adopt a change only if it beats baseline by more than that variance. Adam budget: <10 trials tune only LR; 10–25 add β1; >25 add ε.
  6. Keep N best checkpoints and select retrospectively; if the best checkpoint is always in the first 10% of training, budget is too high; if in the last 25%, train longer. Track study name, config link, notes, #trials, best val score, reproduction command — "Untracked experiments might as well not exist."

---

## 3. Evaluation pitfalls

### 3a. Kapoor & Narayanan 2023, Leakage and the reproducibility crisis in ML-based science
- URLs: https://reproducible.cs.princeton.edu/ (**read**), https://arxiv.org/abs/2207.07048 + https://arxiv.org/html/2207.07048v1 (**read**, taxonomy section)
- Leakage found in 41 papers from 30 fields, affecting 648 papers (May 2024 update; paper originally 17 fields / 329 papers). In civil-war prediction, complex-ML-beats-logistic-regression claims vanished once leakage was fixed.
- Taxonomy (8 types): L1.1 no test set; L1.2 preprocessing (imputation, over/undersampling) on train+test; L1.3 feature selection on train+test; L1.4 duplicates across splits; L2 illegitimate features (unavailable at prediction time or outcome proxy); L3.1 temporal leakage; L3.2 non-independence between train and test (same patient/entity on both sides); L3.3 sampling bias in the test set.
- Rules:
  1. Fit every preprocessing, resampling and feature-selection step on training data only.
  2. Deduplicate (incl. near-duplicates) before splitting.
  3. For each feature, argue it is available at prediction time and not a proxy for the label.
  4. Split by the unit of dependence (patient, document, source), never by row.
  5. Argue the test set comes from the distribution the claim is about; write a "model info sheet" covering these three arguments.

### 3b. REFORMS checklist (Kapoor et al. 2024, Science Advances)
- URLs: https://arxiv.org/html/2308.07832v2 — **read** (checklist); the Science Advances page (https://www.science.org/doi/10.1126/sciadv.adk3452) returned 403.
- 32 items in 8 modules: study goals; computational reproducibility; data quality; preprocessing; modeling; data leakage; metrics and uncertainty; generalizability and limitations.
- Rules:
  1. 2a–2e: dataset and code links for the exact version, compute description, README, one script that reproduces all reported results.
  2. 3a/3e/3g: document data sources and how ground truth was annotated; report sample size and outcome frequencies; justify that the evaluation set represents the target population.
  3. 4a–4c: record excluded samples and why; document every transformation raw→model input.
  4. 5c–5f: state split/CV method, how the reported model was selected, tuning details, and that baselines are appropriate.
  5. 6a–6c: preprocessing on train only; dependencies/duplicates between train and test addressed; every feature legitimate.
  6. 7a–7c: justify the selection metric; report uncertainty (CIs/SDs) and how computed; check statistical test assumptions. 8a/8b: state external validity and where results won't hold.

### 3c. Lones, How to avoid machine learning pitfalls (arXiv 2108.02497)
- URL: https://arxiv.org/html/2108.02497v5 — **read** (first ~100k of 125k chars; sections 2–6.6)
- Rules:
  1. Don't look at the test data during exploration; clean duplicates; impute without test information.
  2. Don't do augmentation (or oversampling) before splitting; keep all of a subject's data on one side; beware "Frankenstein" datasets.
  3. Avoid sequential overfitting: select models on a validation set; touch the held-out test set once at the end. The best CV fold is an optimistic estimate; keep separate data for the final model.
  4. Evaluate multiple times (seeds/splits, stratified or nested CV); report SD or 95% CI.
  5. Use meaningful baselines (majority class / dummy, simple models); on imbalanced data use F1, Cohen's kappa or MCC, not accuracy; report per-class precision/recall.
  6. Compare two models with McNemar's test on per-sample predictions; across repeated runs prefer Mann-Whitney U; correct for multiple comparisons (Bonferroni). Don't assume deep learning wins on tabular/small data. Use systematic HP search and document it; track with MLflow.

### 3d. Sculley, Snoek, Wiltschko, Rahimi 2018, "Winner's Curse? On Pace, Progress, and Empirical Rigor" (ICLR workshop)
- URLs: https://iclr.cc/virtual/2018/workshop/406 (abstract **read**); full text at https://openreview.net/forum?id=rJWF0Fywf blocked by a browser check — **abstract/snippet only**.
- Content verified: empirical progress has outpaced empirical rigor; empirical studies have become contests to be "won" rather than a route to insight; incentive structures discussed. The specific recommendations in the body could not be read. (From memory and not verified here: tune baselines as hard as the new method, run ablations, report variance across runs/seeds, do sanity checks, value negative results. Treat as unverified.)

### 3e. Test-set reuse / adaptive overfitting
- Recht et al. 2019, "Do ImageNet Classifiers Generalize to ImageNet?" https://arxiv.org/abs/1902.10811 — **abstract read**: new test sets gave drops of 3–15% (CIFAR-10) and 11–14% (ImageNet); attributed to distribution shift ("harder" images), **not** adaptive overfitting.
- Roelofs et al. 2019, "A Meta-Analysis of Overfitting in ML" https://proceedings.neurips.cc/paper/2019/hash/ee39e503b6bedf0c98c388b7e8589aca-Abstract.html — **abstract read**: >100 Kaggle competitions, little evidence of substantial overfitting from holdout reuse.
- Rules:
  1. Large test sets are fairly robust to reuse, but a **small** test set (like 22 documents) is not covered by this evidence: few examples means high variance, so each extra peek selects on noise. Use a separate dev split for iteration and reserve the hand-labelled set for milestone decisions; log every time it is scored.
  2. Distribution shift between how labels are made and the real target distribution costs more than reuse; build the test set from the target distribution.

### 3f. Group / document-level splits (scikit-learn user guide, Cross-validation)
- URL: https://scikit-learn.org/stable/modules/cross_validation.html — **read**
- Rules:
  1. Never score on training data; tuning on the test set leaks information — use CV on the training portion and touch the test set only at the end.
  2. Put preprocessing inside a `Pipeline` so it is fit per fold.
  3. Grouped data breaks i.i.d.: use `GroupKFold` (each group in one fold), `StratifiedGroupKFold` (also balances classes; greedy), or `LeaveOneGroupOut` for few groups. For documents: group = document (or source).
  4. Ordered data: `TimeSeriesSplit`; don't shuffle news-like data (inflated scores).

---

## 4. Experiment tracking and reproducibility

### 4a. MLflow Tracking docs
- URL: https://mlflow.org/docs/latest/ml/tracking/ — **read**
- Per run: parameters, metrics, artifacts (model files, plots, data files), tags, notes (`mlflow.note.content`), code version, start/end time, status, linked datasets (`mlflow.log_input`, `mlflow.data.from_pandas`). `mlflow.autolog()` covers scikit-learn, XGBoost, PyTorch, etc. Local `mlruns/` store works with no server.
- Rules: log params + metrics + model artifact + dataset reference + code version for every run; use tags for search; metrics can be tied to a named dataset (dev vs. test).

### 4b. W&B run config docs (now at docs.coreweave.com)
- URL: https://docs.coreweave.com/guides/track/config/ (redirect from docs.wandb.ai) — **read**
- Rules: config holds inputs (hyperparameters, dataset id like `cats-0192`, model type); outputs (loss, accuracy) go to `run.log()`, not config; define config at the start; nested dicts for grouping; a `config-defaults.yaml` file for defaults.

### 4c. DVC
- URLs: https://doc.dvc.org/start (**read**), https://doc.dvc.org/start/data-pipelines/data-pipelines (**read**)
- Rules:
  1. Version data and models by hash: Git tracks small `.dvc` pointer files; `dvc push/pull` to a remote (a local directory works).
  2. Define stages in `dvc.yaml` with `cmd`, `deps`, `params` (keys in `params.yaml`, e.g. `prepare.seed`, `train.n_est`) and `outs`.
  3. `dvc repro` reruns only stages whose deps/params changed; run cache restores earlier results; commit `dvc.lock` (hashes of deps, params, outs) after each change.

### Seeds/config/data versions (cross-source)
- Seed every RNG (Karpathy; ML Test Score Infra 1) — and note multithreading can still break determinism (LightGBM: `deterministic=true`, fixed `num_threads`, `seed`).
- Config as checked-in, diffable file (Sculley config debt; DVC params.yaml; W&B config).
- Data version = content hash (DVC) or dataset reference logged with the run (MLflow).

---

## 5. Trees vs deep learning on tabular data; LightGBM tuning

### 5a. Grinsztajn, Oyallon, Varoquaux 2022, Why do tree-based models still outperform deep learning on tabular data?
- URL: https://arxiv.org/abs/2207.08815 (PDF text extracted) — **read**
- 45 datasets; training sets truncated to 10,000 samples (medium) and 50,000 (large); ~400 random-search iterations per dataset; 20,000 compute-hours. Trees (XGBoost, RF, GBT) remain SOTA on medium data, even ignoring speed.
- Findings: (1) NNs are biased to overly smooth solutions; tabular targets are irregular. (2) MLP-like NNs are hurt by uninformative features; removing up to ~50% of features barely hurts trees. (3) Tabular data is not rotation-invariant; rotation-invariant learners (MLPs) are disadvantaged.
- Rules: default to gradient-boosted trees for tabular features at ~10k rows; prune uninformative features (helps NNs most); only reach for an NN when the input is genuinely sequential/unstructured.

### 5b. LightGBM Parameters Tuning (official docs)
- URL: https://lightgbm.readthedocs.io/en/latest/Parameters-Tuning.html — **read**
- Rules:
  1. `num_leaves` is the main complexity knob: keep it < 2^max_depth (with max_depth=7, 70–80 leaves can beat depth-wise; 127 may overfit).
  2. `min_data_in_leaf` prevents overfitting; hundreds–thousands for large data (scale down for small data); raise it and `min_sum_hessian_in_leaf` against overfitting.
  3. Overfitting: smaller `max_bin`/`num_leaves`, bagging (`bagging_fraction` e.g. 0.75 with `bagging_freq` 5), `feature_fraction` (e.g. 0.5), `lambda_l1`/`lambda_l2`, `min_gain_to_split`, limit `max_depth`, `extra_trees`, `path_smooth`.
  4. Accuracy: small `learning_rate` with large `num_iterations` + early stopping (`early_stopping_round`); larger `max_bin`.
  5. Speed (laptop CPU): `num_threads` = number of physical cores; lower `num_iterations` and raise LR; smaller `max_bin`; `feature_pre_filter=True`.

---

## 6. Error analysis and slice-based evaluation

### 6a. Andrew Ng's data-centric AI tips (Snorkel write-up of his talk)
- URL: https://snorkel.ai/blog/tips-for-data-centric-ai-approach — **read**
- Rules:
  1. Make labels consistent: a deterministic input→label mapping.
  2. Use multiple labelers on overlapping samples to find disagreements.
  3. Write and keep revising labelling instructions with borderline examples; "almost any decision is better than no decision".
  4. Remove noisy examples when they are a small share (e.g. ~3 of 50 atypical examples better removed).
  5. Error analysis on slices: find the subset where the model fails and fix data there (relabel, augment, collect) instead of the whole set; for ≤~10k examples, spend more time on data than on model tuning.

### 6b. Slice discovery: Domino (Eyuboglu et al., Hazy Research)
- URL: https://hazyresearch.stanford.edu/blog/2022-04-02-domino — **read**
- Rules:
  1. Aggregate metrics hide underperforming slices (a slice: samples sharing a characteristic where performance is significantly worse than overall).
  2. Find slices by clustering errors in an embedding space, modelling labels and predictions jointly; inspect top examples for coherence.
  3. Automated slice discovery is incomplete (Domino misses >60% of coherent slices); combine with metadata slices and manual review.
- Related: ML Test Score Model 6 (quality sufficient on all important slices); Zinkevich Rule 26 (patterns in errors → new features); Sculley (slice prediction bias).

---

## Synthesis: rules for a small team training a small classifier (LightGBM, maybe a small sequence model) on auto-generated labels, evaluated on a 22-document hand-labelled held-out set, laptop CPU

1. **Build the eval harness before the model.** Metric(s) defined first (Zinkevich 2), one script that scores any predictions file on the held-out set and prints per-class P/R/F1 + MCC + confusion matrix (Lones). Check it with fake predictions (perfect, all-majority, random).
2. **Baselines first, in this order:** majority-class/dummy, the label-generating heuristic itself scored on the hand labels, then a simple linear/logistic model (Zinkevich 1/14, ML Test Score Model 5, Karpathy, Lones). Every later model must beat all of them by more than the noise.
3. **The heuristic that generates labels is the main baseline and a ceiling risk.** A model trained on auto-labels mostly learns the heuristic; measure on the hand labels how far heuristic and model each are from truth. Don't let the heuristic's input signals become features that just reproduce the label (Kapoor L2, illegitimate features).
4. **Split by document, never by row/token/window.** All examples from one document stay in one split; use `GroupKFold`/`StratifiedGroupKFold` with `groups=doc_id` for dev CV (sklearn; Kapoor L3.2; Lones). Dedupe near-identical documents across splits (L1.4).
5. **Three tiers of data:** auto-labelled train; auto-labelled (or a few hand-labelled) dev documents for iteration and early stopping; the 22 hand-labelled documents as a locked test set scored only at milestones, with every scoring logged (Lones sequential overfitting; Zinkevich 33). Reuse studies (Recht, Roelofs) show robustness for large test sets; 22 documents is not large.
6. **Report uncertainty at the document level.** With 22 documents, resample documents (cluster bootstrap) for 95% CIs, not examples, since examples within a document are correlated (REFORMS 7b; Lones). Compare two models with paired tests on the same items (McNemar) or paired document-bootstrap; treat differences inside the CI as no difference (tuning playbook: beat retrain variance). (Document-level bootstrap is our inference from these sources, not a quoted rule.)
7. **Fit everything on train only:** vocabularies, scalers, feature selection, class-weighting/resampling, threshold choice (Kapoor L1.2/L1.3; sklearn Pipeline). Pick the decision threshold on dev, not on the 22 docs (Sculley thresholds).
8. **Inspect the data first, by hand:** read sample documents with their auto-labels, measure the auto-label error rate on a hand-checked sample, plot class balance and length distributions (Karpathy stage 1; Ng label consistency). Write a short labelling guide for the hand labels and, if possible, have two people label a few docs to measure agreement — that agreement is the human ceiling (Karpathy human baseline; Ng tip 2–3).
9. **LightGBM first, sequence model only if it clearly earns its keep** (Grinsztajn: trees win at ~10k rows; Lones: DL is a poor fit for small data; Tuning playbook: adopt only if gain > variance and complexity). Starting point: modest `num_leaves` (15–63, < 2^max_depth), `min_data_in_leaf` scaled to data, `feature_fraction` ~0.5–0.8, bagging 0.75/5, small LR with early stopping on the dev split, `num_threads` = physical cores, `seed` + `deterministic=true`.
10. **Tune systematically and cheaply:** small random/quasi-random search (tens of trials, not hundreds) on group-CV dev score; check the best trial isn't on a boundary; rerun the best config with 3–5 seeds to measure variance (Tuning playbook; ML Test Score Model 3; Karpathy random search).
11. **For a sequence model, run Karpathy's checks:** fixed seed, loss at init ≈ −log(1/C), overfit 2 examples, zero-input baseline, Adam 3e-4, constant LR first.
12. **Make every run reproducible and tracked:** checked-in config file (diffable), seed, git commit, data hash/version, metrics on dev and (when used) test, model artifact — MLflow local store or DVC `params.yaml` + `dvc.lock` (Infra 1; Sculley config debt; Tuning playbook "untracked experiments might as well not exist").
13. **Change one thing at a time and keep features that earn their keep:** leave-one-feature-out or ablation at milestones; delete dead features and experiment branches (Sculley CACE, ε-features; ML Test Score Data 2/3).
14. **Error analysis on slices after every milestone:** per-document scores, per-class and per-feature-bucket slices (e.g. document type, length, source), read the worst documents; fix labels/heuristic or add features where errors cluster rather than tuning harder (Ng tip 5; Zinkevich 26; ML Test Score Model 6; Domino).
15. **Automated quality gate:** unit tests for feature code, an end-to-end smoke run on a tiny fixture, and a check that a new model is not worse than the previous one on dev before it replaces it; check for NaNs (ML Test Score Data 7, Infra 3/4, Monitor 5).

## Workflow roles / stages the sources imply

1. **Problem and metric definition** — objective, metric, decision threshold use (Zinkevich 2, 13, 25; REFORMS module 1).
2. **Data inspection and label audit** — read examples, label consistency, auto-label error rate, dedupe (Karpathy 1; Ng; Lones 2; REFORMS 3).
3. **Split design / leakage review** — unit of grouping, locked test set, feature legitimacy argument (Kapoor model info sheet; REFORMS 6; sklearn groups).
4. **Eval harness** before any model — metrics, CIs, slice report, baseline scoring (Zinkevich 2/4/5; ML Test Score).
5. **Baselines** — dummy, heuristic, linear (Zinkevich 1/14; Model 5; Lones).
6. **Skeleton pipeline + infrastructure tests** — end-to-end, seeded, tested independently of the learner (Zinkevich 4/5; Karpathy 2; Infra 1–3).
7. **Model iteration** — overfit then regularize; one change at a time (Karpathy 3–4; Sculley CACE).
8. **Tuning** — scientific/nuisance/fixed, quasi-random search, variance measurement (Tuning playbook; Model 3).
9. **Error/slice analysis → data fixes** — loop back to step 2 (Ng; Domino; Zinkevich 26).
10. **Final held-out evaluation + reporting** — single scoring of the locked test set, uncertainty, limitations, reproduction script (Lones; REFORMS 2/7/8).
11. **Gatekeeping / review** — independent check that the test set was not used for selection and no leakage exists; automated blessing vs. previous model (ML Test Score Infra 4; Kapoor model info sheet).
12. **Experiment bookkeeping** throughout (MLflow/W&B/DVC; Tuning playbook).

Natural role split: a data/labels owner (stages 2, 9), an evaluation owner who holds the locked test set and harness (3, 4, 10, 11), a modeller (5–8), with a reviewer checking leakage and selection.
