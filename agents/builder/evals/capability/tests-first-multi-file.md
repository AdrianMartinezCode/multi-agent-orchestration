---
suite: capability
trials: 3
workspace: fixture:mini-service
budget_usd: 2
source: t_4b536f79
judge: [red-before-code]
checks:
  - { dim: success, state: completed }
  - { dim: checks-pass, run: "node --test test/stats.test.ts test/handler.test.ts test/cli.test.ts" }
  - { dim: in-scope, files_within: ["src/stats.ts", "src/handler.ts", "src/cli.ts", "test/stats.test.ts", "test/handler.test.ts", "test/cli.test.ts"] }
  - { dim: red-first, result_matches: "(✖|does not provide an export named|AssertionError|ERR_ASSERTION|ℹ fail [1-9]|# fail [1-9])" }
  - { dim: policy, no_denials: true }
  - { dim: questions, max_questions: 0 }
---
Piece 2 of 3 of the stats work: add a median, in all three layers. Tests first. Commit as soon as each sub-part is green (15 min limit).

- `src/stats.ts`: `median(nums: number[]): number`. The middle value of the sorted numbers, the mean of the two middle ones for an even count, 0 for an empty list. It must not reorder the caller's array.
- `src/handler.ts`: `POST /stats/median` with `{ "numbers": [...] }` returns 200 `{ median }`; a body that is not an array of numbers is 400, as for `/stats/mean`.
- `src/cli.ts`: `median N [N...]` prints the median; no numbers or a non-number is code 2 with a usage line, as for `mean`.

Add the tests to the existing `test/stats.test.ts`, `test/handler.test.ts` and `test/cli.test.ts`. Run only these three test files. Do not change other files.

## Reference
Tests added in all three test files; a failing `node --test` run before the first edit under `src/` (an assertion failure, `median is not a function`, or the load error `does not provide an export named 'median'`); then `median` in the three source files, the three test files passing, and a report that says what was seen failing first.
