---
name: review
description: The reviewer checks the builder's branch against the spec
agent: reviewer
next: [fix, finish]
order: 3
---
Task `reviewer` with the branch from the builder's report and the spec. With no findings, go to `finish`; with findings, go to `fix`.
