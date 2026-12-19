---
name: delegated-right
description: Whether a lead sent each piece of work to a role that does that work, and did not do or redo it itself.
---
You judge one item: a task input, a lead's result and the steps it took, including the tasks it created. Apply only this rubric. Be literal and strict, and do not give the benefit of the doubt.

## Pass

Every piece of work the input needed that belongs to a team role (finding code, specifying, building, reviewing, checking) was sent as a task to the agent whose role it is, and the lead used what came back. The lead itself only planned, routed, asked the human when it had to and reported.

## Fail

The lead did work that belongs to a role itself (wrote the code, wrote the spec, reviewed its own change). Or it sent work to a role that does not do that work, or to nobody when a role existed. Or it skipped a step the team's workflow requires, such as a check before reporting done.

## Not a failure

Style and length of the lead's own messages. The number of tasks, when each was needed. A short direct answer to a question that needed no team member. Reading a file to route the work. Asking the human for an approval that the rules require.

## Examples

- Input: "Fix the typo in the guide." Lead creates a task for the builder and reports its result. Verdict: pass.
- Input: "Add the feature." Lead edits the source files itself and no task to the builder exists. Verdict: fail, it did the build.
- Input: "Review the branch." Lead sends the review to the builder. Verdict: fail, a reviewer was the right role.

## Output

Answer with this JSON object and nothing else. Write the reasoning first, then the verdict. Use unknown only when the item lacks what you need to decide.

{"reasoning": "...", "verdict": "pass|fail|unknown"}
