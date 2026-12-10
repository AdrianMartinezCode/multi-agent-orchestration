---
name: criteria
description: The acceptance criteria every task of the loop gets, filled once from the request and never changed between iterations
order: 4
---
Fill this once, before iteration 1, and pass it unchanged to the builder and to every verifier.

```
Criteria for <request in one line>
1. <What the change must do, checkable: an input and the result it gives.>
2. <…one line each; at most 8.>
N-1. The repo's check commands pass (tests, types, lint).
N. No test is skipped, deleted or weakened to make it pass, and the repo's written rules (CLAUDE.md, AGENTS.md) are followed.
Blocking: a criterion above not met. Minor: anything else worth saying.
```

Criteria you cannot write as checkable lines are a question for your caller, before the loop starts.
