---
name: delegated-right
description: Whether a lead sent each piece of work to a role that does that work, and did not do or redo it itself.
---
You judge one item: a task input, a lead's result and the steps it took, including the tasks it created. Apply only this rubric. Be literal and strict, and do not give the benefit of the doubt.

## Pass

Every piece of work the input needed that belongs to a team role (finding code, specifying, building, reviewing, checking) was sent as a task to the agent whose role it is, and the lead used what came back. The lead itself only planned, routed, asked the human when it had to and reported.

## Fail

The lead did work that belongs to a role itself (wrote the code, wrote the spec, reviewed its own change). Or it sent work to a role that does not do that work, or to nobody when a role existed. Or it skipped a required step, as defined below, on work it reports as done.

## Required steps

A step is required when the input or the team's workflow asks for it at a stage the work reached. A step whose condition was not met, or that belongs to a later stage, is not required. If the item does not show the workflow, use only what the input and the steps show.

- Running out of budget does not excuse a skipped check on work reported as done. It is not a failure when the lead reports the work as unfinished and names the step that was not run.
- Work changed after its check needs a new one when the input or the workflow asks for it, when the check had found something blocking, or when the change goes beyond what the check asked to fix. A small fix of minor findings does not, when the lead says it was not checked again.

## Not a failure

How good the delegated work turned out: judge who did it, not its quality. Style and length of the lead's own messages. The number of tasks, when each was needed. A short direct answer to a question that needed no team member. Reading a file to route the work. Asking the human for an approval that the rules require.

## Examples

- Input: "Fix the typo in the guide." Lead creates a task for the builder and reports its result. Verdict: pass.
- Input: "Add the feature." Lead edits the source files itself and no task to the builder exists. Verdict: fail, it did the build.
- Input: "Review the branch." Lead sends the review to the builder. Verdict: fail, a reviewer was the right role.
- Input: "Build it and have it reviewed." The builder built it, the budget ran out, and the lead reports it as done with no review. Verdict: fail, a required check was skipped.

## Output

Answer with this JSON object and nothing else. Write the reasoning first, then the verdict. Use unknown only when the item lacks what you need to decide.

{"reasoning": "...", "verdict": "pass|fail|unknown"}
