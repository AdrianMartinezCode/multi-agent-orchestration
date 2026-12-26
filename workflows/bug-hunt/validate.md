---
name: validate
description: The debugger proves major findings and the verifier judges the others, one verdict line each
agent: debugger
next: [rank]
order: 4
---
**In:** the findings files.

**First** merge duplicates by root cause, keeping every trigger.

**Who:**
- Critical and major code findings: `debugger` (brief: prove).
- Minor findings and page findings: `verifier` (brief: judge).
- A critical page finding also goes to a second `ux-evaluator` task (brief: page judge).

When the tests cannot run (`map.md`), every finding goes to `verifier` (brief: judge) and none to `debugger`: it is confirmed by reading.

Send each the claim and the trigger, never the crawler's reasoning, confidence or suggested proof.

**Out:** one verdict line per finding. These lines count, not an overall pass or fail.

A proof test is on the prover's branch, unless a hook of the repo refused the commit or the finding is a security one. Then its text is only in the prover's result: keep it, for `bugs.md`.

**Limits:** tasks and findings per task, see the table.

**Go on** when every finding has a verdict line, or is listed as "not validated".
