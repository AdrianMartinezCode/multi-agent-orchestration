---
name: verification-before-completion
description: Before saying work is done, fixed or passing, run the command that proves it and read its output. Load it before you commit, hand back a result or write a verdict.
---
# Verification before completion

Why: "should work now" is a guess. A claim in a result is read by the next agent or the human as a fact, so it needs an output behind it.

## 1. The rule

No claim of done, fixed, passing or clean without a command you ran in this turn, after the last change, and whose output you read.

1. **Name** the command that proves the claim.
2. **Run** the whole of it, not a part.
3. **Read** the output and the exit status; count failures.
4. **Compare** to the claim. If they differ, report the real state first, with the failing lines.
5. Only then write the claim, with the command next to it.

## 2. What proves what

| Claim | Needs | Does not prove it |
|---|---|---|
| Tests pass | the full test command, 0 failures | an earlier run, one file, "should pass" |
| Types are clean | the typecheck command | tests passing |
| Lint is clean | the lint command | the typecheck |
| Build works | the build command, exit 0 | lint or tests |
| Bug fixed | the original symptom no longer happens, and the reproduction test passes | "I changed the code that causes it" |
| Regression test is real | red without the fix, green with it | one green run |
| A subagent's work is done | `git diff` and `git status` show it, and you ran the checks | its report saying it succeeded |
| The spec is met | each item of the spec checked one by one | tests passing |

## 3. In the result

Report each check command you ran, last, with its result (pass, or the failing lines). Say what you did not run and why, for example a command the gate does not allow. Never write "all tests pass" without the command that showed it.

## 4. Warning signs

- "should", "probably", "seems to", "looks correct".
- Wanting to commit or hand back before a check has run.
- Counting a partial run (one file, one package) as the whole.
- Taking a subagent's or a tool's "success" as evidence.

Any of these: run the command first.

Adapted from obra/superpowers skills/verification-before-completion (MIT).
