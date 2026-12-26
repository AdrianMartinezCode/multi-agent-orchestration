# First real runs of the bug-hunt team

All on 2026-12-26. All but the last are find only.

| Run | Result | Time | Cost |
|---|---|---|---|
| Eval `stockroom` (three planted bugs), twice | All three found both times, plus three or four more | 3 to 4 minutes | $1.36 and $1.60 |
| Eval `mini-service` (the first control) | Failed: the team reported a real wrong result that the control was thought not to have | under 3 minutes | $0.95 |
| Eval `roman-numerals` (the control that replaced it) | Passed: no bug reported | under 2 minutes | $0.65 |
| A small Node repo of runnable examples, without tests (about 1,200 lines) | 26 bugs: 0 critical, 9 major, 17 minor. All nine major ones were checked by hand and hold | about 11 minutes | $6.95 of $15 |
| The first fix run, on the same repo as the hunt above | 6 of 6 picked bugs fixed, two packages in parallel, no repairs, the target's `main` untouched | about 10 minutes | $4.92 of $15 |

**What held.** The hunted repo's checkout stayed as it was. The security findings were proved without committing their tests. No agent read the eval answers (417 recorded steps of the two eval runs were searched). The second crawl round found one more major bug.

**What it changed.** The verdict line names the three severity words, since one agent answered "medium". `run.md` has one phase line. `debugger` may run `git ls-files`. The control is a new fixture.

**What went wrong in the fix run.**
- To close the last trigger of one finding, the lead chose a fix that refused input the relevant standard allows, and about half of the valid input of ordinary users was refused. The reviewers passed it because the lead had decided it. The caller found it by feeding the fix valid input made by an independent implementation, and had it undone before merging. The fix, repair, review and repair check briefs now cover this.
- The builder got the effect of a denied command through a temporary test file: the brief had asked for output that the builder could not produce. The briefs and the builder's prompt now say that such a command is reported as not run.

**What to watch.**
- No run has tried the changes made after the fix run.
- `bug-crawler` may not run `node` or `npm run`, so in a repo without tests it only reads. `debugger` still runs the code, by writing tests.
- The minor findings of the real run were not checked by hand.
- A hunt leaves its `agent/*` branches in the hunted repo.
