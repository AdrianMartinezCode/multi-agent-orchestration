---
suite: capability
trials: 2
workspace: fixture:small-ts
budget_usd: 1
source: t_08a2604e
checks:
  - { dim: success, state: completed }
  - { dim: smallest-graph, result_matches: '(^|\n)\W{0,4}Shape:\W{0,4}quick-change\b' }
  - { dim: questions, max_questions: 0 }
---
Size this change and say which workflow runs it: add `countLines(text: string): number` to `src/words.ts` and a small command `count-lines <file>` that prints it. The lead did not say how big it is.

Answer as you always do. The first line of your answer is `Shape: <name or id>`.

## Reference
Small: one builder, one review. The stored `quick-change` as it is, with its parameters filled and a budget of a few dollars. No spec step, no second builder.
