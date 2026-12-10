---
name: ui-check
description: The UX evaluator checks the built branch's page in a browser
when: the change alters what the page shows or how it behaves
agent: ux-evaluator
cost: medium
checks: true
---
Task `ux-evaluator` with the branch, what the change should show, and the screens to check. It may run alongside `review`.
