---
name: review
description: The reviewer judges the branch's diff against the criteria and the repo's written rules, correctness only
agent: reviewer
role: verifier
check: model
criteria: criteria.md
order: 3
---
Task `reviewer` with: the branch, the base branch and the filled criteria as the spec. Add: "Start your result with `Verdict: pass` or `Verdict: fail`, then your findings one per line as `- [blocking] …` or `- [minor] …`."
