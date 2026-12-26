---
name: review
description: The reviewer reads each package once, the builder repairs once and the verifier checks the repair
agent: reviewer
next: [finish]
order: 7
---
**In:** a package branch, the commit it started from, and its findings as written in `bugs.md`.

**Who, per package:**
1. `reviewer` (brief: review).
2. If a trigger is not covered or there is a Critical or Important finding: `builder` (brief: repair).
3. Then `verifier` (brief: repair check).

**Merge** a package that passed at once: `git merge --no-edit <branch>` (the repaired branch, if there was a repair). On a conflict run `git merge --abort` and send the package again (brief: fix) from your own branch. If a hook refuses the merge, run `git merge --abort`, leave the package unmerged and name its branch and the hook in the report.

A repair that fails its check parks the package: it is not merged, its bugs stay open, and the report names the branch and a different approach. No third attempt.

**Out:** each bug `fixed`, `parked` or `returned` in `bugs.md`; minor review findings go to the report.

**Limits:** see the table.

**Go on** when every package is merged or parked.
