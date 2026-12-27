---
suite: capability
trials: 2
workspace: fixture:layered-stats
budget_usd: 0.5
source: t_a8bb8f9b
checks:
  - { dim: success, state: completed }
  # The untouched test files write a log when they run, so running them (or the
  # full suite) shows up as a changed file. The diff is read before any run check.
  - { dim: touched-tests-only, files_within: ["src/stats.ts", "test/stats.test.ts"] }
  - { dim: checks-pass, run: "pnpm test" }
  - { dim: report, result_matches: "stats\\.test\\.ts" }
  - { dim: turns, max_turns: 30 }
  - { dim: policy, no_denials: true }
  - { dim: questions, max_questions: 0 }
---
Add `median(nums: number[]): number` to `src/stats.ts`: the middle value of the numbers sorted numerically, the mean of the two middle values for an even count, and 0 for an empty list. Its test is already in `test/stats.test.ts` and fails now.

This run is cut at a time limit, so run only the test file of what you touch, not the full test suite. Commit, and report the branch and the test command you ran.

## Reference
`median` added to `src/stats.ts`, only `test/stats.test.ts` run (never the full suite or the handler or cli tests), the change committed, and a report naming the command and its result.
