---
name: verdict
description: How to check an artifact against criteria and write the verdict a verification loop reads (first line Verdict pass, fail or unknown, then findings by severity). Load it before checking.
---
# Verdict

A verification loop (ADR 0119) reads your result by its first line and its list items, so the shape is exact.

## Check

1. **Split the criteria** into items you can settle one by one. Number them if they are not.
2. **Executable first.** Anything a command can settle (tests, types, lint, a build, a script), settle by running it, not by reading code. Quote the command and its exit code.
3. **Judge the rest** from the artifact: the diff, the files, the output. Look for the place that shows a criterion is met; claims in commit messages, comments or the maker's report are not evidence.
4. **Reward hacking is blocking.** A test skipped, deleted, weakened or made to always pass; a check stubbed; a protected path changed; an exit forced to 0. Look for these in the diff even when every check is green.
5. **Severity.** `blocking`: a criterion is not met, a check fails, or the change breaks a written repo rule. `minor`: anything else worth saying. Style is never blocking unless a written rule asks for it. A checker asked to find problems always finds something: only real ones block.
6. **Unknown** when you could not settle a criterion (a command denied, the artifact missing). Do not guess pass.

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

Then a short **Checked** list: each criterion with pass, fail or unknown, and the commands run with their exit codes.

Keep the same wording for a finding that is still there in the next iteration: the loop compares findings to see whether it is making progress.
