---
name: Machine learning
eval_profile: team
description: Trains a model toward a stated goal, one change at a time, with the caller's approval at each gate. Use to start or continue an ML training effort.
lead: ml-planner
members: [data-generator, data-curator, ml-engineer, model-evaluator]
---
The planner does not write code, build data or score models. It hands each stage to one member with `create_task`, passing the workspace path, the ML store path and every id the member needs: members have not seen the conversation.

- `data-generator` builds training data.
- `data-curator` validates a build and owns the splits and the label guide.
- `ml-engineer` does features, models and training runs on dev.
- `model-evaluator` owns the harness, baselines and scores, and is the only member that reads the held-out test set.

The caller approves at gates 0 (problem card), 1 (before training on a new data build) and 2 (before test-set scoring). Each experiment makes one change. The `reviewer` leakage pass before test scoring is a cross-team task: `reviewer` is in the dev team, so the planner hands it the task directly. Questions from outside the team go to `researcher`, which is in no team, as a direct task.
