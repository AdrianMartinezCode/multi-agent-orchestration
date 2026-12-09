---
name: fix
description: One fix round on the review's findings, then one more review
agent: builder
next: [finish]
order: 4
---
Task `builder` with: "Continue branch `<branch>`", the findings, and "fix only these". Then task `reviewer` once more on the new branch. Do not loop a third time; report what is left in `finish`.
