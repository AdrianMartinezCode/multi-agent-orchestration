# 0199. A team and a workflow that hunt the bugs of any repo

Status: accepted (2026-12-26)

## Context

A bug hunt over a whole repo worked on 2026-12-26, but it was led by hand: one person split the repo into areas, started the readers, checked their claims, ranked them and handed out the fixes. No agent could run it. `lead` runs one change and writes no files, and `reviewer` reads one diff, returns a few findings and writes none either.

## Decision

- A `bughunt` team with two new agents. `bughunt-lead` keeps the run files, ranks, packages and merges into its own worktree branch. `bug-crawler` reads one area and writes each finding as it finds it.
- Existing agents do the rest: `scout` maps, `debugger` and `verifier` validate, `builder` fixes, `reviewer` reviews and `ux-evaluator` does all browser work.
- A `bug-hunt` workflow of kind `sequence`: scope, map, crawl, validate, rank, fix, review, finish. A find-only hunt ends at rank. The human is asked at most twice, for the scope and budget and for which bugs to fix.
- A hunt's files are in the writer's own worktree: `bughunt/<task id>/` for the lead and the crawler, `runs/<id>/UX-REPORT.md` for `ux-evaluator`. The target's checkout is not edited, and nothing is pushed or merged into its branches.
- A hunt is kept in bounds by 20 subtasks, at most two crawl rounds and a budget by size. Find plus fix in one task is at most $45, so that the lead still has room to report. Of the hunt's budget only the $50 ceiling on the lead's task is enforced.
- `ux-evaluator` gets two devserver commands for a repo that is not this one, `dev` (`npm run dev`) and `start` (`npm start`).

Building it changed three things in the first design:

- Each package that passes its review is merged in the `review` step, at once, because a package that shares files with it starts from the lead's branch.
- A medium hunt at its maximums does not fit in 20 subtasks, so `rank` counts what is left, fixes what fits and leaves the rest open with the text of a follow-up task.
- `debugger` cannot check out a commit, so when the target's checkout has moved it judges against `git show <sha>:<path>`.

The devserver also refuses an `npm` command where the working directory has no `package.json`: npm would otherwise run the script of a parent folder's project, and an agent's worktree sits inside this server's repo.

## Consequences

- A hunt is continued with `Continue <run folder> from <step>, budget $<n>[, fix: <ids>]`, where the step is `crawl`, `validate`, `rank` or `fix`. It copies the old run files, because its lead cannot write to the old folder, and counts cost from zero, keeping the earlier cost on its own line. Before `fix` it keeps the old base commit, since the findings are about it; at `fix` it takes the current one.
- A budget below the ceiling is advisory: `create_task` has no budget field.
- A hunt leaves worktrees and branches to prune.
- No agent skips a commit hook. Where a hook refuses a commit, a proof test stays uncommitted and its text goes in the result; a fix that cannot be committed is returned, uncommitted in the builder's worktree.
- A hunt runs the target's own install scripts and tests on this machine, so it is for trusted repos only.
- Tests run for Node, Python, Go, Cargo and `make test`. In another language, or when the tests cannot run here, a finding is confirmed by reading and the hunt is find only. Tests that already fail at the base commit are passed to the fix, review and check briefs and do not count against a repair.
- The page of another repo opens with `npm run dev`, `npm start` or a URL the task gives. Otherwise its UI is read as source and reported as not opened.
- The eval cases and a real find-only hunt on a small repo came before the first real fix run, on that same repo. What each showed, and what the fix run changed in the briefs, is in [first runs](../plan/bug-hunt/first-run.md).

## Alternatives considered

- A run folder all agents share: an edit outside an agent's workspace is denied by a firm rule, so it needs a core gate change.
- A separate validator agent: `debugger` and `verifier` did that job in the hand-led hunt.
- Extending `reviewer` to read a whole area: it would mix two jobs.
- A verification loop or an adaptive plan instead of a sequence: there is no single maker and artifact, and the steps never change.
