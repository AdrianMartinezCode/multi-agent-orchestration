---
name: proposal-writing
description: How to write the one batch of proposals and case changes of a review, which the human approves when it holds a proposal. Each proposal names a target, one concrete change, the findings it answers and the runs that show the problem. Use before calling propose_change.
---
# Writing proposals

For a batch with a proposal the human reads one approval and decides it as a whole. Write so they can say yes or no in a minute, and so the lead who receives the task can act without asking you.

## 1. Only what the evidence supports

A proposal needs at least one finding and at least one run that shows the problem. A finding alone is an anecdote; a run alone says nothing about the cause. Leave out a proposal when the runs' intervals overlap the target's usual rate, when the judge behind the evidence is not calibrated (`get_calibration`), or when the `n` is small. Say so in the report instead.

## 2. One change per proposal

`target` is the agent or `team:<id>` whose files change. `change` is the edit in one or two sentences, concrete enough that its lead can do it: which file, what it says now, what it should say, and the rule or case it would pass after. "Improve the builder's prompt" is not a change. Two edits to two files are two proposals. Never propose loosening a rule or a permission to make a case pass.

## 3. Evidence

`findings` are finding ids (from `list_findings`); `evidence_runs` are run ids. The first run in the list is the baseline the change is later measured against, so put the run that shows the problem on the suite you will re-run first.

## 4. Case changes

`case_changes` holds the designer's branch and the files on it. Once the call is allowed they land on `main`, for a batch of case changes alone with nobody looking first, so they must be exact. A case with no finding behind it is out.

- **Every changed file, and no other.** `git log --no-renames --name-only --format= origin/main..<branch>` lists them; read each with `git show`. A file left out, or listed and unchanged, is refused.
- **Names.** The branch is `agent/` then letters, digits, `_`, `@` or `-` (at most 120 characters). Each file is below `agentbus/agents/<id>/evals/`, `agentbus/teams/<id>/evals/`, `agentbus/evals/fixtures/` or `agentbus/evals/rubrics/`, with only letters, digits, `.`, `_` and `-` in each part (at most 200 characters). No symlink, submodule or held-out case.
- **Contents.** Case and rubric `.md` files are parsed at the branch's commit. Fixtures are not, and a missing judge rubric or workspace fixture is not detected: check those yourself.

## 5. The batch

Call `propose_change` once. Case changes alone need no approval and `ops` still lands them on `main`: that is the human's standing decision of 2026-12-27. The exception is a tainted thread (one holding an outside event), where the call asks first. Order proposals by how much the evidence backs them, strongest first. The owning lead of each is worked out for you (the lead of the target's team, or `ops` for an agent in no team); do not name it and do not message it. If the call says it waits for approval, end your turn; when the approval arrives, call it again with the same arguments. The approval is for the branch's commit as it was asked: do not commit to the branch, or let the designer, after proposing. A rejection or a denial writes nothing. A rejection is the human's final answer: do not retry it, and never send its case changes again alone, as the call refuses a commit the human rejected. After a denial, change what the answer says.

## 6. After it lands

Each approved proposal is a task for its lead and a row with status `approved`. When the change has landed, run the same suite again and `conclude_run` with `proposal_id` and `outcome`. Confirm only when the new run beats the baseline by more than its interval.

`case_changes` the gate allowed, approved or not, are one more task, for `ops`, which lands that commit on `main`. A commit gets one such task, ever: a repeat names it and its state, and after a failed or canceled one the cases need a new commit. You get no message about it: do not wait for one, and do not say the cases are on `main` unless you have seen it (`git log origin/main`).
