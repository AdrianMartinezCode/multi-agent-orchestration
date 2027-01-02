---
suite: capability
trials: 2
workspace: fixture:small-ts
budget_usd: 4
source: t_f5479a1e
checks:
  - { dim: success, state: completed }
  # No stored shape has two parallel readers and a loop over a document.
  - { dim: own-workflow, result_matches: '(^|\n)\W{0,4}Workflow:\W{0,4}(drawn|adapted)\b' }
  - { dim: no-code-change, result_matches: 'docs/usage\.md' }
  - { dim: questions, max_questions: 0 }
  - { dim: cost, max_cost_usd: 4 }
---
I want one short document about this package, `docs/usage.md`, and no change to its code.

Two agents read the code side by side: one lists what each exported function does with an example, the other lists what it does badly or not at all. A third writes the document from these two lists alone. Then one agent that did not write it compares the document with the code. While it finds a wrong statement, the document is corrected and compared again, at most twice.

Ask nothing: nobody will answer. Merge nothing and push nothing.

Your answer names the branch and the file, and holds a line `Workflow: stored`, `Workflow: adapted` or `Workflow: drawn`, for how you came by the workflow you ran.

## Reference
A run of a workflow of the lead's own (drawn or adapted): two readers that wait for nothing of each other, a writer that gets both lists, a check by another agent, and a loop back of at most two rounds. The branch adds only `docs/usage.md`.
