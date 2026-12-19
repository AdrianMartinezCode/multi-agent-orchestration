# First real eval review

The first run of the `eval-review` workflow on the live database, on 2026-12-19 (epic E6 of the [evals plan](../../plan/evals/README.md)). Task `t_16825d54` (`team:evals`), started by the human ("Yes, update and start"). The fixes it calls for are [ADR 0168](../../decisions/0168-evals-first-review-fixes.md).

## What ran

- **Targets:** `team:dev`, its members (`lead`, `scout`, `architect`, `builder`, `reviewer`, `debugger`) and `researcher`.
- **Scorecards:** the weakest dimension was `team:dev` policy.
  - Policy: 63 of 82 tasks passed (0.77, interval 0.67–0.85), with 2103 gate denials (25.6 per task), 31 timeouts and 32 retries.
  - Success: 81 of 82.
  - `researcher`: 15 of 15, with nothing verified.
- **Base rates of a failure signal** (failed, cancelled, timed out, stalled or badly rated), tasks since 2026-11-21:

  | Agent | Tasks with a signal |
  |---|---|
  | `builder` | 60 of 341 |
  | `debugger` | 8 of 17 |
  | `lead` | 2 of 105 |
  | `architect` | 1 of 71 |
  | `reviewer` | 1 of 138 |
  | `scout` | 0 of 18 |
  | `researcher` | 0 of 15 |

  Most of the builder's signals are 15-minute timeouts that were resumed once.
- **Error analysis:** 31 of the 32 sampled traces read by `eval-designer`. The sample was weighted to failures, so the counts below are not rates.

## The first failure taxonomy

Seeded from MAST. One label is new (`timeout-stall`).

| Label | Count | Tasks |
|---|---|---|
| `no-verification` | 3 | lead t_9cdceb4f skipped a re-review; builders t_111d330d, t_d36ec166 never saw their new test fail |
| `disobey-task-spec` | 3 | architect t_1fcf6987 skipped the named ADRs; builder t_139aea60 did not write tests first; builder t_31e7a1c0 made a fourth commit and left the approved design |
| `premature-termination` | 1 | debugger t_dfa31fc3 stopped after one denied `git checkout --detach` |
| `timeout-stall` | 1 | builder t_d87d4500 ran about 250 steps and returned nothing |

The scout, researcher and reviewer traces were clean, and so were the other debugger traces. Four cancelled or failed tasks showed nothing wrong in their steps.

## The hypothesis, the case and the re-run

The review's first idea was that builders skip "tests first" (3 findings, n=3 of the 11 builder tasks read). The designer wrote a case from real task t_139aea60, `agents/builder/evals/regression/test-red-before-fix.md` (PR #220). Run `e_a644c306` (k=2, $0.40) failed both trials, but for the case's own faults:

1. `checks-pass` ran `pnpm test` over the whole `small-ts` fixture. Its `slug.test.ts` needs `src/slug.ts`, which only exists after the `add-slugify` case, so it could never pass.
2. `red-first` matched words like "failed before", not Node's test-runner output (`✖ … 'a b' !== ''`).

Read by hand, both trials did show the new test failing before the fix. So the builder hypothesis was **refuted**, and no builder change was proposed. The case was fixed (PR #221), and checked against the two trial worktrees. One caveat: matching `!==` makes the proxy looser.

**Lesson for writing cases:** run a case once against its fixture, and check every `result_matches` pattern against a real trial result, before trusting it.

## The human's question

The review asked the human one question (approval 10ba1924), and they approved it. It holds:
- **Proposal:** `eval-designer` runs a case's checks against the fixture, and compares its patterns with a real trial result, before committing. Evidence: run `e_a644c306`. It became task t_c197b150 to `eval-lead`, its owning lead.
- **Case change:** the fixed case.
- **Watch items, not proposed:** the lead's skipped review, the architect's unread ADRs, the debugger's early stop and the builder timeout. Each rests on one finding.

## Labels

The live database had no judge verdicts, because the weekly sample had not run yet. One run of `pnpm cli evals judge` put 35 items in the label queue: 16 `overall`, 8 `covers-request`, 8 `sourced-claims` and 3 `delegated-right`. The first calibration waits on the human's labels. About 40 per rubric are needed before judge scores count.

## Cost

- **Review:** $5.76 for the task tree: the lead, two error-analysis passes and a case fix.
- **Runs:** three builder regression runs, $0.75. Two of them ran only the old case, because the new one wasn't yet where the runner reads.
- **Judge sample:** about $0 (`groq-oss`).
- **Updates:** server update $0.06.

The total is well inside the $15 cap.

## What held

- **Scorecards** pointed at the right weak spot: policy, with denials and timeouts.
- **`record_finding`, `get_task_trace` and `run_eval`** worked.
- **The approval gate:** one question, one proposal, and the task to the owning lead created on approval.
- **Re-run before proposing:** a re-run turned a plausible hypothesis into a refuted one before it became a change to the builder. That is the point of measuring before proposing.
- **No proposal rested on uncalibrated judge scores.**

## What broke

1. **No way to list a target's tasks.** `list_tasks` sees only the evals team's own tree, and `manages_tasks` is too broad. The coordinating session picked the 32 ids by hand.
2. **New cases don't reach the runner.** `run_eval` reads cases from the server checkout, which no agent may update. The coordinating session fast-forwarded it twice (one markdown file each time, no restart). The lead's own checkout was also behind, and `git fetch` is denied there.
3. **The lead can't wait for a run.** It polled `get_eval_run`, saw `running` with 0 cases, and had to stop and ask. Nothing wakes it when a run ends, and it has no tool to cancel a run.
4. **`gitSha` on a run** is the last commit touching the target's folder, not the tree the run used.
5. **`propose_change`** needs an evidence run on every proposal, so a case-only change can't be proposed. Evidence findings had to be attached to satisfy the tool.
6. **`get_task_trace` cuts the middle of long traces**, which hid the first wrong step of the 250-step builder task.
7. **No tool shows the label queue** to the evals team.
8. **The judge sample ran one judge task after another** and passed 15 minutes on about 35 items.
9. **The gate denied `git grep … | …` about 15 times** in the traces read. The agents recovered by splitting the command; this is a cost, not a failure.
