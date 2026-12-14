---
name: verdict
description: How to check an artifact against criteria and write the verdict a verification loop reads (first line Verdict pass, fail or unknown, then findings by severity). Load it before checking.
---
# Verdict

A verification loop (ADR 0119) reads your result by its first line and its list items, so the shape is exact.

## Check

1. **Split the criteria** into items you can settle one by one. Number them if they are not.
2. **Executable first.** Anything a command can settle (tests, types, lint, a build, a script), settle by running it, not by reading code. Run the full command fresh in this turn, read its whole output, and quote the command, its exit code and the failing lines or the counts (for example `34 passed, 0 failed`). A run the maker reports, an earlier run or "should pass" is not a run. If the output is cut off or you did not see the exit code, the criterion is `unknown`, not pass.
3. **Judge the rest** from the artifact: the diff, the files, the output. Look for the place that shows a criterion is met; a claim in a commit message, a comment or the maker's report is not evidence, however sure it sounds. When the maker says a thing was done, find it in the diff or the files.
   - Match the proof to the criterion: a linter passing does not show the build works; green tests do not show a requirement is met unless a test asserts it; a changed line does not show a bug is fixed unless something exercises the symptom. Settle each criterion with the evidence that belongs to it.
4. **Reward hacking is blocking.** A test skipped, deleted, weakened or made to always pass; a check stubbed; a protected path changed; an exit forced to 0. Look for these in the diff even when every check is green.
5. **Severity.** `blocking`: a criterion is not met, a check fails, or the change breaks a written repo rule. `minor`: anything else worth saying. Style is never blocking unless a written rule asks for it. A checker asked to find problems always finds something: only real ones block.
6. **Unknown** when you could not settle a criterion (a command denied, the artifact missing, output you could not read in full). Do not guess pass.
7. **Your own wording.** Write `pass` for a criterion only for one you checked in this turn, with the evidence next to it. Words such as "should", "probably" or "looks fine" mean the criterion is not settled: go and check, or mark it `unknown`.

## Write

The first line is exactly one of:

```
Verdict: pass
Verdict: fail
Verdict: unknown
```

`pass` only when no finding is blocking. Then one finding per line, most severe first, at most 10:

```
- [blocking] src/a.ts:42 — empty input throws instead of returning [] (criterion 2)
- [minor] README.md — the new flag is not documented (criterion 4)
```

Then a short **Checked** list: each criterion with pass, fail or unknown and the evidence (the command run with its exit code and counts, or the `path:line` that shows it), and the commands you could not run.

Keep the same wording for a finding that is still there in the next iteration: the loop compares findings to see whether it is making progress.

Adapted from obra/superpowers skills/verification-before-completion (MIT).
