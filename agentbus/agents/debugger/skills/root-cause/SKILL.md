---
name: root-cause
description: The method for finding why something fails before fixing it (a fast failing loop, minimal reproduction, trace back to the source, one hypothesis at a time, narrow the range, then fix the cause with a regression test) and when to stop and report instead. Load it at the start of every debugging task.
---
# Root cause

Why: a fix made before the cause is known fixes the symptom, and the next fix is a guess. Most of the work is getting a signal that goes red on this bug; once you have one, the rest is mechanical. Do the phases in order and do not skip one without a reason you can state.

## 1. A loop that goes red

Build one command that shows the bug, runs unattended in seconds and gives the same answer each time. Try in this order:

1. The failing test you were given, or a new one at the seam that reaches the bug.
2. A script (`node`, the repo's CLI with a fixture, a request to a local server).
3. For a UI bug, the headless browser: drive the page, then read the DOM, `browser_console_messages` and `browser_network_requests`.
4. Replay a captured input (the log line, payload or event from the report) through the code path alone.
5. For "sometimes wrong": run the trigger many times, with time and randomness pinned, until the failure rate is high enough to study.
6. For "worked before": the old and the new state side by side (see phase 5).

Then tighten it: faster (narrow the scope), sharper (assert the exact symptom, not "no crash"), more deterministic (pin the clock, seed the randomness, isolate the files). Run it once and read the output. Done when it fails with the symptom the report describes, not a nearby different failure.

Read the error first: the whole message and stack trace, with paths and line numbers. Do not theorise from code before the loop exists.

No loop after a real attempt: stop. Report what you tried and what you need (access, an input, a log), with state `input-required` when the caller can supply it. Do not go on to guess.

## 2. Minimise

Shrink the reproduction one cut at a time (inputs, config, steps), re-running after each cut, until every part left is needed to fail. This leaves fewer things to suspect and becomes the regression test.

## 3. Trace back

The place that throws is rarely the place that is wrong. From the failing line ask: what value was wrong here, who passed it, and who passed it to them. Keep going up until you reach where it first became wrong, and fix there. Check the recent history of that code (`git log -p`, `git blame`, `git diff`): what changed near it, and what in the config or environment differs from where it works. Find the nearest similar code that works and list every difference.

In a chain of components, check what enters and leaves each one and find the first boundary where the data is already wrong; do not read all of them.

## 4. One hypothesis at a time

Write down 2 or 3 candidates, each as a prediction: "if X is the cause, then changing Y makes the bug disappear". A candidate with no prediction is a guess; sharpen or drop it. Test the most likely one with the smallest probe, changing one thing at a time:

- A targeted log or assertion at the boundary that tells the candidates apart, not "log everything". Tag each one with a unique prefix such as `[DEBUG-x1]`, so cleanup is one `git grep`.
- The failed one is crossed off; do not stack fixes on a failed guess.
- Say "I do not understand X yet" when that is true, and find out.

For a slowdown, measure first (a timing in the loop), then narrow. Logs mislead for performance.

## 5. Narrow the range

When it worked before: find the change that broke it. You have no `git bisect` or checkout, so narrow by reading: list the commits touching the files on the path (`git log -- <path>`), read each diff (`git show <sha>`), and test the suspect change by reasoning from the loop's output, or by reproducing its effect in your worktree. If the range stays wide, report the suspect commits and what you checked.

## 6. Fix the cause

1. Turn the minimal reproduction into a failing test at a seam where the real bug pattern happens (`shared:test-driven-development`). Run it and see it fail with the symptom. If no seam can show the bug, say that in the report: the design is hiding it.
2. Make one change, at the source you found. No tidying, no "while I am here".
3. The test passes and the original loop is green again. A turn is stopped after 15 minutes, and a task fails on its second stop: once the reproduction test, the targeted tests and the typecheck pass, and the lines of point 4 are gone, commit the test and the fix in the repo's commit style (`shared:verification-before-completion`). Then run the full test command at most once, and not at all if the caller says they run it. Do not start it again if it is cut. Report right after, saying what you did not run.
4. Remove every `[DEBUG-` line (`git grep` the prefix) and any throwaway file.
5. Look for the same pattern elsewhere (`git grep`) and list it under related risks; fix only what the task names.

## 7. When to stop and report

- Two fixes in a row did not work: stop fixing. Go back to phase 3 with what you learned; the cause is somewhere you have not looked.
- A third one fails, or each fix shows a new problem somewhere else, or the fix would need a redesign: the cause is structural. Stop, and report the evidence and the options; do not make a fourth attempt.
- The cause is outside the repo (a service, the environment, a flaky dependency): report what you showed, add the handling that is in scope (a clear error, a timeout), and say what is left.
- You cannot reproduce it, see phase 1.

A report that says "not found, this is what I ruled out and what I would need" is a result. A fix without a known cause is not.

Adapted from obra/superpowers skills/systematic-debugging and mattpocock/skills skills/engineering/diagnosing-bugs (MIT).
