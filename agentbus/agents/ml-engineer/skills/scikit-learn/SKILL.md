---
name: scikit-learn
description: How to build and run one scikit-learn experiment without leakage - pipelines, grouped cross-validation on dev, seeds, saved predictions. Load it before writing features, a model or a training script.
---
# scikit-learn for one experiment

You change one thing and measure it on dev. The result is only worth something if nothing from outside train leaked into it and the run can be repeated.

## Pipeline: fit on train only

- Put every step that learns from data (imputer, scaler, encoder, vocabulary, feature selection, thresholds) inside one `Pipeline` or `ColumnTransformer` with the model. `fit` on train; `predict` on dev. Never call `fit` or `fit_transform` on dev or on train plus dev.
- Cross-validation then refits every step per fold. A scaler fitted before the split is leakage even when the model is fitted after it.
- Use `OneHotEncoder(handle_unknown="ignore")` so a category unseen in train does not crash a dev fold.
- Trees do not need scaling; linear models, SVM, KNN and neural nets do.
- Keep the whole fitted pipeline as the model file (`joblib.dump`), so a run can predict from raw features alone.

```python
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

prep = ColumnTransformer([
    ("num", StandardScaler(), num_cols),
    ("cat", OneHotEncoder(handle_unknown="ignore"), cat_cols),
])
model = Pipeline([("prep", prep), ("clf", HistGradientBoostingClassifier(random_state=seed))])
```

## Splits and cross-validation

- Use the split manifest as given. Rows of one work are not independent: cross-validate with `GroupKFold` (or `StratifiedGroupKFold` when classes are rare), `groups` = the work id. Class stratification alone does not stop leakage between pages of one work.
- Tune and compare inside train and dev only. Pass the same grouping to the inner search (`GridSearchCV(..., cv=GroupKFold(...))` and `fit(X, y, groups=g)`).
- Imbalanced classes: score with macro F1 or per-class precision and recall, not accuracy; `class_weight="balanced"` is the first thing to try before resampling. Resample only inside the training fold.
- Keep tuning small; the task names one change. A wide search on dev overfits dev.

```python
from sklearn.model_selection import GroupKFold, cross_validate

cv = GroupKFold(n_splits=5)
res = cross_validate(model, X, y, groups=g, cv=cv, scoring="f1_macro", return_train_score=True)
```

A train score far above the dev score is overfitting; a dev score above the train score means look for a leak.

## Seeds and repeatability

- Pass `random_state=seed` to every estimator, splitter and sampler that takes one, and set `numpy` and `random` seeds in the script. Record the seed in the run's config.
- Run the final setting with 3 seeds and report mean and spread. A gain smaller than the spread is not a gain.
- `n_jobs=-1` is fine for most estimators; check a repeated run with the same seed gives the same predictions before trusting it.

## Warnings and sample-run checks

- `ConvergenceWarning`: raise `max_iter` or scale the features; do not hide the warning.
- Large data: `HistGradientBoostingClassifier`, `SGDClassifier`, or `partial_fit`, before cutting rows.
- All predictions one class, NaN scores, or a flat loss on the sample run mean a bug in features or labels; fix that before any full run.

## Save for the evaluator

Write `<store>/runs/<run-id>/predictions.csv` for dev (and for train if the plan asks for it): one row per item with the document id, item id, true label, predicted class and the score or probability of each class. Predict with the saved pipeline, not with a copy of its logic. The evaluator recomputes every metric from this file, so metrics you print are for your own check only. Also write the model file (`model.joblib`) and a config with the seed, the manifest hash and the git commit.

## PyTorch

A neural model is a task of its own. Same rules: normalisation statistics from train only, a seeded `torch.manual_seed`, grouped splits, a sample run first, the same predictions file.

Adapted from K-Dense-AI/scientific-agent-skills skills/scikit-learn (MIT; the skill's own front matter says BSD-3-Clause).
