# 0183. Judge again what a rubric edit left behind

- Status: accepted
- Date: 2026-12-24
- Amends: [0162](0162-evals.md) §5

## Context

Editing a rubric makes a new version, and calibration compares a judge's
verdict with a label of the same version
([0180](0180-evals-automatic-labelling.md),
[0182](0182-tighter-rubric-wording.md)). The labeller labels the earlier items
again, but the judge did not judge them again: the sample only covers a period,
a week by default. So the new labels had no verdict to be compared with. A wider
`--since` also picks tasks that were never judged, and each of them then costs a
label.

## Decision

- A pair of a task and a rubric is **stale** when it has a judge row of a real
  task (no run) and no `pass` or `fail` as its newest verdict at the rubric's
  current version.
- The rubric and the version come from the stored grader
  (`judge:<rubric>@<sha>`), because a profile may name a dimension differently
  from its rubric. The new row keeps the dimension of the pair's newest row.
- `evals judge --stale` judges the stale pairs alone. A call without `since`,
  from the CLI or `judge_sample`, judges the week's sample and then the stale
  pairs, so a review does not depend on somebody remembering the flag. A call
  with `since` is unchanged.
- The judging, the cache, the parallel limit and the $1 cap of a call are the
  sample's own.
- A pair never judged is never added. A rubric with no file, a task that is gone
  and the tasks the sample leaves out are skipped.

## Consequences

- After a rubric edit, a call costs up to the cap until every earlier item of
  that rubric is judged again; what the cap leaves waits for the next call. In a
  default call the week's sample goes first, so a busy week can leave stale
  pairs waiting.
- A pair that always grades `unknown` is tried again by every call.
