---
name: eval-audit
description: How to audit what the evals team produced. Check a judge against the human labels, a case against what it claims to grade, and a proposal against its evidence. Use when the lead hands you one of the three.
---
# Auditing the evals team's work

State what you audit in one line, then run the checks for that kind. Every point ends with the number or the line that decides it.

## A judge's verdicts

1. `get_calibration` for the rubric. Report `n`, TPR, TNR, kappa and `calibrated`. With `n` under 20, or no labelled failures, say the judge cannot be trusted either way.
2. Read five judged tasks where the verdict and the human label (or the feedback rating) disagree. Is the rubric unclear there, or the judge wrong? Quote the rubric line.
3. Check that the rubric's version (the blob sha) is the one the verdicts used. Verdicts of an older version say nothing about the current file.

## A set of cases

1. Read each case's input and checks. Does a pass of the checks mean the agent did the thing the case claims? A check that always passes (`state: completed` alone) catches nothing.
2. Is it traced back? `source:` should name a task whose finding it answers; read that task and compare.
3. Could the input leak the answer, or only work when the agent is told what to do? Is it held out in any way it should not be? A case in `agentbus/agents/` or `agentbus/teams/` is never held out.
4. If a run of it exists, read `get_eval_run`: pass@1 and pass^k with the trials. A case every trial passes or every trial fails on a fresh agent is probably too easy or broken.

## A proposal

1. Is each finding id real (`list_findings`) and does its task show the failure the proposal names?
2. Does each evidence run show the problem on that target (`get_eval_run`)? Compare the rate and its interval with the target's scorecard: a difference smaller than the interval is noise.
3. Is the change the narrowest that answers the finding? Does it loosen a rule or a permission? Does it touch more than the one target?
4. Would a re-run measure it: is there a suite and a case that fail today and should pass after?

## Verdict

`holds` when every point checked out; `weak` when the evidence is thin but nothing is wrong; `does not hold` when a point fails. List each problem with the file, run id or finding id. Say what you could not check. You change nothing.
