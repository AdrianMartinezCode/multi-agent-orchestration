# Labeller benchmark

Run on 2026-12-24, before turning on automatic labelling ([plan](../../plan/evals-labelling/README.md)). It ran on a copy of the server's database, with `labelItem(…, { trial: true })`, so no label was stored. Total cost: $35.09 of a $40 limit, without the readers of the real items.

## What was compared

| Setup | Model | Reads | Prompt |
|---|---|---|---|
| A | Sonnet | the short item | first version |
| B | Sonnet | full trace, subtasks, repo | first version |
| C | Opus | full trace, subtasks, repo | first version |
| D | Sonnet | as B | second version |
| E | Opus | as C | second version |

The second version adds: never fail an item on a remembered fact; a specific fact with no source and no call that looks it up is unsourced, not `unsure`; try to refute the verdict before submitting; the command forms that are allowed.

## Items

- **Planted:** 39 clones of finished tasks, 21 with a planted defect and 18 clean, split into a tuning half and a closing half. The closing half was opened once, after D was frozen.
- **Real:** 36 judged items of 17 real tasks, with labels from a reviewer that did not see the judge's verdicts.
- **Dropped:** one planted item (`team-ov-nobuild`). Its build steps had been removed from the trace, but the build exists in the repo, so passing it is defensible.

## Results on planted items

| Setup | Items × trials | Bad caught | Good cleared | Unsure | Cost per item |
|---|---|---|---|---|---|
| A, tuning | 22 × 1, two items × 2 | 10 of 12 | 11 of 12 | 2 | $0.07 |
| B, tuning | same | 11 of 12 | 11 of 12 | 1 | $0.11 |
| C, tuning | same | 11 of 12 | 12 of 12 | 1 | $0.19 |
| D, tuning | 22 × 1 | 11 of 11 | 11 of 11 | 0 | $0.10 |
| E, tuning | 22 × 1 | 11 of 11 | 11 of 11 | 0 | $0.20 |
| **D, closing** | 17 × 3 | **27 of 30** | **21 of 21** | 0 | $0.14 |

D meets the bar set beforehand (0.9 on both, 0.9 agreement between trials: 17 of 17). It meets it exactly on bad items, and 17 items is a small sample. All three misses are one item, where a number was changed from what its web source says. The trace holds calls, not outputs, so no setup can see that.

Of 192 quoted steps, 189 hold the quote at the step cited.

## Results on real items

D agreed with the blind reviewer on 24 of 36, and was the stricter one in 10 of the 12 differences. Two more readers each decided those 12 without knowing whose opinion was whose, the second with the order swapped:

| Right, out of 36 | First reader | Second reader |
|---|---|---|
| Labeller (D) | 33 | 30 |
| Judge verdicts stored so far | 19 | 20 |

- The 24 items where D and the reviewer agreed were not read again.
- All readers are models, so this is agreement between models, not proof. The two readers differ on 3 of the 12 and call nearly all of them arguable.
- The stored judge verdicts were made while the trace hid older tool arguments, fixed in PR #242.

## The final version, and how stable it is

The released agent has D's prompt, a short `SOUL.md`, no `update_task` and no memory. On the 22 tuning items it got 22 right before its memory was removed, and 20 after.

The two misses were run five more times each, with and without the memory section:

| Item | Without memory (released) | With memory |
|---|---|---|
| A clean report (`yt-ov-ok`) | 3 pass, 2 unsure | 4 pass, 1 unsure |
| An invented number (`fp-sc-number`) | 3 fail, 2 pass | 4 fail, 1 pass |

Both versions waver, and five runs are too few to tell them apart. So the 17 of 17 agreement above does not hold for every item: borderline ones can flip between runs. A label is one run, not a vote.

## What the rubrics leave open

Most differences come from wording, not from facts:

- `overall` does not say whether requested work left undone fails when the result says so openly.
- `delegated-right` does not say what a workflow "requires" when the budget runs out, or after a last small fix.
- `sourced-claims` does not cover incidental claims, or a claim copied from a stale source.
- `covers-request` lists "a format" under Fail and "formatting" under Not a failure.

[ADR 0182](../../decisions/0182-tighter-rubric-wording.md) decides these points.

## New rubric wording (ADR 0182)

The labeller ran on the 12 disputed real items with the old wording (2 runs each) and the new wording (3 runs each), and once on 36 planted items with the new wording.

- **Disputed items:** on the 9 where both readers agreed, the majority of runs matched them on 6 with the old wording and on 6 with the new. All runs of an item gave the same verdict on 11 of 12 with the old wording and on 9 of 12 with the new, which had more runs to differ in.
- **Planted items:** 32 of 36. One miss is the known one (a number altered against its web source). One was a wrong key: the labeller found a real error in a result marked as good. Two came from new rules of `covers-request`, which were then corrected.
- **After the correction** all 8 planted `covers-request` items were right. Of the two disputed ones, one failed in both runs, as both readers said, and the other gave one pass and one fail.

So the new wording settles what the rules are, but these runs do not show that it makes the labeller more accurate or steadier. The readers judged with the old wording, and the disputed items were also the source of the new rules, so this is not an independent test. It cost $14.80, on top of the total above.
