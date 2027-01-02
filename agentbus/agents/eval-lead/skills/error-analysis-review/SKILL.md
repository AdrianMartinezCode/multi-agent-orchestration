---
name: error-analysis-review
description: How to read the designer's findings before anything is proposed. Check that each label matches its task, that failures are counted by their first wrong step, and which findings are one problem. Use after the designer returns and before cases or proposals.
---
# Reviewing error analysis

Findings are the base of every proposal, so a wrong one costs more here than later. Read them as the human would read a bug list.

## 1. Spot-check against the task

Take a sample: every finding if there are ten or fewer, otherwise five and the three with the most weight. For each, read the task with `get_task_trace` (its input, steps and result) and the finding's `note`. Does the note describe the first wrong step? Does the label say the same as the note? A finding whose note and label disagree goes back to the designer with the step quoted.

## 2. Count by cause

Group findings by `target` and `label`. A label that shows up in several tasks of one target is a pattern; one task is an incident. Count tasks, not findings: one task with three findings is still one task. Show the counts with the number of tasks looked at (`n`), since "3 of 4" and "3 of 40" are different claims.

## 3. Merge and split

Two findings in different words about the same step are one problem: keep one. One note that holds two independent failures is two: ask the designer to split it. A label used only once that no seed label covers is not yet a pattern; keep it, do not build a case on it alone.

## 4. Against the scorecard and the judge

Compare the patterns with the scorecard (`get_scorecard`): do the failing tasks account for the weak dimension? If a judge graded the tasks, check `get_calibration`: a verdict from a judge that is not calibrated is a lead, not proof. Ask `eval-auditor` to check when a proposal would rest on it.

## 5. Decide

Say what the evidence supports, what it only hints at, and what the next run should test. Cases are written for the first group; hints become a capability case at most. Do not carry an unchecked finding into a proposal.
