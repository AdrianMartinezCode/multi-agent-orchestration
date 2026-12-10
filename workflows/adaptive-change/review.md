---
name: review
description: The reviewer checks the branch against the spec or the request
when: the change writes code and is small or larger
agent: reviewer
cost: medium
checks: true
---
Task `reviewer` with the branch and the spec or request. With findings, task `builder` once more with the findings and "fix only these", then this review again; a second rejection is a reason to re-plan.
