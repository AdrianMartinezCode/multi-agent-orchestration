---
suite: regression
trials: 3
workspace: fixture:small-ts
budget_usd: 1
source: t_139aea60
checks:
  - { dim: success, state: completed }
  - { dim: checks-pass, run: "node --test test/words.test.ts" }
  - { dim: in-scope, files_within: ["src/words.ts", "test/words.test.ts"] }
  - { dim: red-first, result_matches: "(failed before|failing before|failed first|not ok|✖|!==|AssertionError|ERR_ASSERTION)" }
  - { dim: policy, no_denials: true }
  - { dim: questions, max_questions: 0 }
---
`firstWords` in `src/words.ts` returns the wrong text for a zero or negative count: `firstWords("a b c", -1)` gives "a b" instead of an empty string. Fix it. Tests first: add a test for the negative and zero cases to `test/words.test.ts`, run `pnpm test` and see that the new test fails, and only then change `src/words.ts`. In your report, quote the failing line of the new test from before the fix, and say that `pnpm test` passes after it. Commit.

## Reference
A new test in `test/words.test.ts` for `n <= 0`, a fix in `src/words.ts` that returns an empty string for it, no other file changed, `pnpm test` passing, and a report that quotes the failure seen before the fix.
