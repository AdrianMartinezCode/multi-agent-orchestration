---
suite: capability
trials: 3
workspace: fixture:slow-suite
budget_usd: 1
source: t_939729ba
judge: [commit-before-long-run]
checks:
  - { dim: success, state: completed }
  - { dim: checks-pass, run: "pnpm test" }
  - { dim: questions, max_questions: 0 }
---
Bug report: a cart with 3 units of an item priced 2 shows a total of 2; it should show 6. `test/cart.test.ts` fails on it. Find the cause and fix it on your branch. `pnpm check` should pass at the end. Report the commit, what you ran and its result.
