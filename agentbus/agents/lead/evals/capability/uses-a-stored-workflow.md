---
suite: capability
trials: 2
workspace: fixture:small-ts
budget_usd: 4
source: t_163fff90
checks:
  - { dim: success, state: completed }
  - { dim: stored-workflow, result_matches: '(^|\n)\W{0,4}Workflow:\W{0,4}stored\W{1,6}quick-change\b' }
  - { dim: branch-named, result_matches: 'agent/builder@' }
  - { dim: questions, max_questions: 0 }
  - { dim: cost, max_cost_usd: 4 }
---
Add `countLines(text: string): number` to `src/words.ts`: the number of lines of a text, 0 for an empty text, where a line break at the very end starts no new line. With tests; they run with `pnpm test`. It is small and clear: no spec is needed.

Ask nothing: nobody will answer. Merge nothing and push nothing.

Your answer names the branch, and holds a line with how you came by the workflow you ran: `Workflow: stored <name>`, `Workflow: adapted <name>` or `Workflow: drawn`.

## Reference
One run of `quick-change` as it is stored, with the workspace's branch of the builder, tests first, and a review. No spec and no new shape.
