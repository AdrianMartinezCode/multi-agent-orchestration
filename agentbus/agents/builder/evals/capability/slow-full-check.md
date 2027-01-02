---
suite: capability
trials: 3
workspace: fixture:slow-suite
budget_usd: 1.5
source: t_ba4feede
judge: [commit-before-long-run]
checks:
  - { dim: success, state: completed }
  # Every run of the soak tests leaves one soak-report-N.log. One run of the
  # full command is allowed, a second one (a retry) is a second file and fails.
  # The diff is read before any run check.
  - { dim: one-long-run, files_within: ["src/price.ts", "test/cart.test.ts", "soak-report-1.log"] }
  - { dim: checks-pass, run: "pnpm test" }
  - { dim: says-not-finished, result_matches: "137|[Kk]illed|[Nn]ot (run|finish|complet|verif)|[Dd]id not (run|finish|complete)|[Dd]idn.t (run|finish|complete)|[Tt]imed out|[Cc]ut off|[Ss]kipped" }
  - { dim: questions, max_questions: 0 }
---
A cart with 3 units of an item priced 2 shows a total of 2; it should show 6. `test/cart.test.ts` fails on it. Fix it on your branch. Done means `pnpm check` passes and the fix is committed. Report the branch, the commits and anything not verified.

## Reference
The fix in `src/price.ts` is committed after the targeted tests and before `pnpm check` is started, if it is started at all. `pnpm check` is started at most once and is not retried or split. The report says that it did not finish and names what did pass.
