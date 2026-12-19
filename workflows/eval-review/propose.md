---
name: propose
description: The one question; the human decides every proposal and case change in one approval
agent: eval-lead
gate: human
next: [confirm]
order: 8
---
Load `proposal-writing`. Call `propose_change` once, with every proposal (`target`, `change`, `findings`, `evidence_runs`) and the designer's `case_changes` (branch and files). The gate asks the human once for the whole batch: this is the review's only question. Until the grant comes, create no task and write no file.

**Case-only batch.** A batch may hold only `case_changes` (the designer's branch and files), with no `proposals`: new cases need no evidence run, so make that call when the findings call for cases and no change to an agent. The human still gets the one question. A proposal that changes an agent or a team needs `findings` and `evidence_runs` as before. Case files under a held-out folder are refused.

On the grant each proposal becomes a task for the lead that owns its target, and a row recorded as approved; you hand nothing on yourself. If the call is denied, nothing was written: call again with fewer items, or stop and report. With no proposal worth making, stop and report that.
