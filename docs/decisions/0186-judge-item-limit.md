# 0186. A sampling call makes at most 40 new judge tasks

- Status: accepted
- Date: 2026-12-25
- Amends: [0162](0162-evals.md) §5

## Context

The only limit of one judging call was $1 of judge cost. A judge that reports no
cost never reaches it. A rubric edit can also make many items stale at once
([0183](0183-evals-judge-stale.md)), so one call could judge all of them.

## Decision

- One call of the judge sample makes at most 40 new judge tasks, from the CLI
  and from `judge_sample`. `evals judge --max-items <n>` sets another limit.
- Cached verdicts do not count, since they make no task. A judge task that was
  made counts however it ends.
- The $1 cap stays here, and [ADR 0185](0185-eval-judge-on-sonnet.md) raises
  it to $5. The call stops at whichever it reaches first.
- When the limit leaves items unjudged, `evals judge` prints that it stopped
  early. `judge_sample` returns before the judging ends, so its description
  states the limit and tells the caller to wait before calling again.

## Consequences

- What the limit leaves waits for the next call.
- An `unknown` answer is not cached, so its item makes a judge task again on the
  next call. With 40 or more items that always grade `unknown` first in the pick
  order, later picks are not reached without a higher `--max-items`.
- Known limit, older than this change: a call made while another is still
  judging can judge the same items twice.
