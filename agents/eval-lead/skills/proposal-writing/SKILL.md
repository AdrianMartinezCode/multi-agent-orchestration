---
name: proposal-writing
description: How to write the one batch of proposals and case changes the human approves. Each proposal names a target, one concrete change, the findings it answers and the runs that show the problem. Use before calling propose_change.
---
# Writing proposals

The human reads one approval and decides it as a whole. Write so they can say yes or no in a minute, and so the lead who receives the task can act without asking you.

## 1. Only what the evidence supports

A proposal needs at least one finding and at least one run that shows the problem. A finding alone is an anecdote; a run alone says nothing about the cause. Leave out a proposal when the runs' intervals overlap the target's usual rate, when the judge behind the evidence is not calibrated (`get_calibration`), or when the `n` is small. Say so in the report instead.

## 2. One change per proposal

`target` is the agent or `team:<id>` whose files change. `change` is the edit in one or two sentences, concrete enough that its lead can do it: which file, what it says now, what it should say, and the rule or case it would pass after. "Improve the builder's prompt" is not a change. Two edits to two files are two proposals. Never propose loosening a rule or a permission to make a case pass.

## 3. Evidence

`findings` are finding ids (from `list_findings`); `evidence_runs` are run ids. The first run in the list is the baseline the change is later measured against, so put the run that shows the problem on the suite you will re-run first.

## 4. Case changes

`case_changes` holds the designer's branch and the files on it. Check with `git show` that each file is under an `evals` folder and that the branch holds nothing else. A case with no finding behind it is out.

## 5. The batch

Call `propose_change` once. Order proposals by how much the evidence backs them, strongest first. The owning lead of each is worked out for you (the lead of the target's team, or `ops` for an agent in no team); do not name it and do not message it. If the call says it waits for approval, end your turn; when the approval arrives, call it again with the same arguments. A denial writes nothing: change what the answer says, or call it again with fewer items.

## 6. After it lands

Each approved proposal is a task for its lead and a row with status `approved`. When the change has landed, run the same suite again and `conclude_run` with `proposal_id` and `outcome`. Confirm only when the new run beats the baseline by more than its interval.
