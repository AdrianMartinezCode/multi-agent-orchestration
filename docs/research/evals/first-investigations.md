# First real investigations

The first runs of the `eval-investigate` workflow ([ADR 0173](../../decisions/0173-evals-reports-and-investigations.md)) on the live database, on 2026-12-24. Both were about `builder`. Costs of tasks that took several turns are the real ones, not the stored ones ([ADR 0175](../../decisions/0175-turn-share-of-session-totals.md)).

## 1. A report from a session: tests written after the code

- **Report** `rp_efeb6c43`: on three large pieces of epic E7, `builder` did not see its new tests fail first. One brief said "Tests first".
- **Investigation** `t_96fc9fc6`: closed as `confirmed`, medium, in 44 s for $0.19. It read the three cited tasks but took no sample of others, ran nothing and made no proposal.
- **Follow-up** `t_d73559b2` (about $2.06): a sample of 10 recent tasks. Four had tests to judge, and all four saw them fail first, one of them only partly. It proposed a rule for `builder` and a new case, with no run that showed the problem.
- **The case, on `builder` before the rule** (run `e_00d76b2c`, $0.70): scored 0 of 3. The steps show the opposite. In all three trials, for all three layers, the test was edited and run before the source was touched. Both failing checks were faults of the case: a command the gate denies to `builder`, and a quote the brief never asked for.
- **Outcome:** the human merged the rule knowing it is **unproven**. The case went to the regression suite, where it guards the habit. The lapse has only been seen on large pieces under a time limit, and no case reproduces it yet.

## 2. The daily check: fewer verified tasks

- **Reports** `rp_240f86e1`, `rp_1af280ec` and `rp_99c0d850`, opened by the server.
- **Investigation** `t_b03d1950`: closed all three as `not-reproduced` for $0.09. Verified tasks went from 19 of 38 to 18 of 53, and the intervals overlap. Success stayed at 95%.
- **Noticed on the way, not looked into:** timeouts of `builder` rose from 6 to 66 in a week, while its tasks went from 114 to 252.

## What we learned

- **Measure before proposing.** The `proposal-writing` skill asks for a run that shows the problem; the workflow's `act` step lets a `confirmed` verdict propose without one. The skill is right: a run first would have shown that `builder` passes.
- **A new case needs one run before anyone trusts its score.** Its checks can be wrong in ways reading does not show. Read the steps of the first run, not only the verdicts.
- **A judge can be right when the code checks are wrong.** The uncalibrated `red-before-code` judge passed all three trials, as the steps do.
- **The daily check is too sensitive:** it opened three reports on a difference that chance explains.

## Open

- Make `act` require a run that shows the problem, or say plainly that the change is unproven.
- Make the daily check ignore a drop whose intervals overlap.
- Look into the rise in `builder` timeouts.
