---
name: finish
description: Check your branch as a whole, look at UI fixes in a browser and write the report
agent: bughunt-lead
next: []
order: 8
---
**In:** your branch with the merged packages.

**Do** (with nothing merged, go to 4):
1. `verifier` (brief: final check), with no other task open.
2. It fails, beyond the tests that already failed at the base commit: one `builder` task on your branch (brief: repair), then merge that branch. A test that fails twice in full runs may be a real race: report it, do not run it again.
3. UI fixes: `ux-evaluator` (brief: browser check). What it still sees broken goes in the report as `open`.
4. Write `report.md`.

**Out:** your final answer is the report: what was found and fixed, what was not covered or not run, the cost, and your branch with the command to merge it, `git merge <branch>`. Merging is the human's, never yours.

**Limits:** see the table.
