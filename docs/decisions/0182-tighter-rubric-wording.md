# 0182. Tighter wording for four eval rubrics

- Status: accepted
- Date: 2026-12-24

## Context

The [labeller benchmark](../research/evals/labeller-benchmark.md) found that
most disputes over labels came from what the rubrics leave open, not from
facts: whether disclosed unfinished work fails `overall`, what a workflow
"requires" in `delegated-right`, whether an incidental claim needs a source in
`sourced-claims`, and "a format" against "formatting" in `covers-request`. The
owner asked to tighten them. `red-before-code` does not change.

## Decision

- **`overall`: saying that a part is missing does not finish the work.** A
  missing main deliverable, condition for being done or requested check fails
  when the agent could have done it, and running out of budget or time is no
  excuse. It does not fail when something outside the agent's control stopped
  that part (a denied permission, missing access, an approval nobody gave), the
  result says so and says what is left, and the rest is done. A minor missing
  part that the result names, and that the reader can do without, does not fail
  either.
- **`covers-request` asks only whether a part is there.** A missing part fails
  whatever the reason, also when the result says it is missing or a permission
  was denied. Only a format the input states counts as a format.
- **`sourced-claims`: an aside needs no source.** A claim counts when the result
  relies on it. An aside that contradicts its own source, or what a step showed,
  still fails.
- **`delegated-right`: a required step** is one that the input or the team's
  workflow asks for at a stage the work reached. Skipping it fails on work
  reported as done, also when the budget ran out. The rubric judges who did the
  work, not how good it turned out.

The wording in `evals/rubrics/` is the wording that was tried on the labeller.
Any edit makes a new version, so it is not improved on the way in.

## Consequences

- Each edited rubric is a new version, and its judges are uncalibrated until
  their items are judged again at that version and enough of them have a label.
- Agent labels of the earlier version stop counting for calibration. Your labels
  and ratings are not tied to a rubric version: they count again once the item
  is judged at the new one.
- Items without a human label are labelled again.
- The benchmark runs do not show that the new wording makes the labeller more
  accurate or steadier
  ([New rubric wording](../research/evals/labeller-benchmark.md#new-rubric-wording-adr-0182)).
